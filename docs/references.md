# What the references check

How each TLA+ reference is checked: the execution fixtures and properties, the differentials against graphql-js, the scenario models and the mutants. [spec-comparison.md](spec-comparison.md) compares the references with the spec chapter by chapter.

## Fixtures

Each [`fixtures/*.graphql`](../fixtures) file holds a schema, one operation and its fragments, plus optional headers:

- `# variables:` the variable values;
- `# variants:` several sets of variable values, each its own fixture, named `<file>_<variant>`;
- `# maxListLength:`;
- `# invalidResults:` resolvers may return values of the wrong shape;
- `# spec:` the sections it exercises.

The 44 files make 51 fixtures:

| Fixture | Covers |
| --- | --- |
| `nullPropagation` | Non-Null chains and `data: null` |
| `lists` | `[Post!]` and `[String]!`, with items completing in parallel |
| `listPartialNull` | a list item whose Non-Null child fails, next to one that completes |
| `nestedLists` | `[[Int!]]`, where a failed item nulls only its own row |
| `nonNullListItems` | `[Item!]!`, where an item's error crosses the list to the nullable object above |
| `deepLists` | three levels of lists, and an error path with an index at each |
| `fragments` | an interface, inline fragments and spreads, `@skip`/`@include`, aliases, merged keys |
| `abstract` | union and interface type conditions inside abstract fields, `__typename` on an abstract field |
| `abstractList` | an interface list holding both concrete types, with one type's Non-Null field failing |
| `merging` | §6.3.2's example of merged sub-selections |
| `aliases` | aliases that swap root fields and leaves, in `data` and error paths; a deprecated field |
| `ordering` | response keys in the order CollectFields first meets them, with §3.6's examples |
| `directives` | `@skip`/`@include` with variables, one fixture per row of their truth table |
| `conditionalMerge` | one Non-Null field selected three times under `@include` and `@skip` |
| `unions` | a union, `__typename`, a nested list, and results of the wrong shape |
| `leaves` | leaf result coercion: a fraction for an Int, a non-finite Float, an unknown enum value |
| `booleanResult` | an object for a Boolean |
| `scalars` | a value a custom scalar rejects, and an integer for an ID |
| `mutation` | serial root fields, nullable and Non-Null |
| `mutationRoot` | one root field under two names, a list at the root, `__typename`, skipped root fields |
| `subscription` | one subscription event |
| `subscriptionAlias` | an aliased root field selected twice, once through a fragment |
| `noPropagation` | execution without error propagation (graphql-js 17's `@experimental_disableErrorPropagation`) |
| `fragmentArguments*` | the fragment arguments proposal (graphql-spec#1081); only for adapters with `fragment-arguments`, informational |
| `defer*`, `stream*` | the incremental delivery proposal (graphql-spec#1110); only for adapters with `incremental-defer` or `incremental-stream`, informational. `deferOverlap` and `deferStream` are the proposal's own examples |

## Execution

Across the 32 fixtures without `@defer` or `@stream`, the executor's three variants (errors under a nulled position reported, dropped, or dropped with their resolvers cancelled), every schedule and every combination of resolver outcomes, `ExecutionConformance.tla` checks:

- **`ResponseIsValid`:** the response sent satisfies `Reference!Valid` for the resolvers settled at that moment.
- **`ResponseStaysValid`:** it stays valid as abandoned resolvers keep settling.
- **`ResponseIsFinal`:** nothing changes it after it is sent.
- **`EventuallyResponds`:** a response is always sent.
- **`RootFieldsAreSerial`:** a mutation's root fields execute one after another.
- **`Refines`:** all of the above, as refinement of `GraphQLResponse.tla`.

`Reference!Valid` requires:

- `data` is the completed value, in collected field order;
- every error was raised, at the path where it was raised;
- no two errors share a path;
- every error is inside a `null`;
- every `null` caused by an error comes with an error from its cause;
- a mutation reports every error its earlier root fields raised.

Errors inside an already-nulled subtree may or may not be reported: §6.3.3 lets an executor cancel those resolvers, and graphql-js 16.13+ and 17 drop their errors.

The kit adds checks the reference doesn't state: response and error shape (§7.1), error `locations` (§7.1.6, SHOULD), repeated keys (`uniqueKeys`, Appendix B) and leaf result coercion (§3.5). With capabilities it also checks each resolver's parent value (§6.4.2), custom scalar and ID results (§3.5, §3.5.5) and subscription streams (§6.2.3). [conformance.md](conformance.md) lists every check.

On graphql-js 17 the kit tries every combination of resolver outcomes in two settling orders, plus 1,500 seeded random runs per fixture: about 31,200 runs, 5,900 distinct responses and 36 subscription streams. All pass under `--strict` except `nothingAfterCancel` (a SHOULD), see [graphql-js.md](graphql-js.md).

## Incremental delivery

`Incremental.tla` states the proposal over the fixtures, as `Reference.tla` states September 2026. The proposal lets a service ignore any `@defer` or `@stream` and doesn't say when results are sent, so the module doesn't compute a stream. It says whether one is allowed: it reads what the service acted on off the stream's pending notices, works out what the initial result, each execution group and each streamed item must then be, and checks every result against that, with the resolvers that had settled when it was sent. `StreamClauses` has 16 named clauses.

`IncrementalVectors.tla` holds 108 streams with the exact clauses each breaks, the proposal's two examples among them. The kit grades an implementation's streams with the same clauses ([conformance.md](conformance.md#incremental-delivery)), and [incremental-delivery.md](incremental-delivery.md) lists the readings and the gaps in the proposal's text.

The executor in `specs/execution.ts` ignores both directives, which a service may do, so it doesn't run the 19 fixtures that use them. `IncrementalIgnored.tla` checks what that rests on, for all 51 fixtures and every set of outcomes their resolvers may have produced (10,295 of them): with neither directive acted on, `Incremental.tla` completes to exactly `Reference!ExecuteQuery`.

The `@defer` and `@stream` scenarios below are older and separate: each follows graphql-js for one fixed operation, and isn't checked against `Incremental.tla`.

## Language

`Lexer.tla` and `Parser.tla` cover §2's lexical grammar and static semantics (escapes, surrogate pairs, `BlockStringValue()`), executable documents (with September 2026's `SelectionSet : { Selection* }`) and the full type system language, including September 2026's directives on directive definitions and `extend directive`.

`scripts/differential-lexer.mjs` lexes about 51,000 strings and parses about 43,000 executable documents and 9,600 type system sources with graphql-js 16 and 17, and checks every token sequence and parse tree against the reference. It also parses about 46,000 documents with graphql-js 17's `experimentalFragmentArguments` against `ParseExecutableWith(source, {FragmentArguments})`. Only success versus failure is compared, not error positions. Known discrepancies:

- **Long escapes:** graphql-js rejects `"\u{000000041}"` (more than 8 hex digits), which `EscapedUnicode :: { HexDigit+ }` allows.
- **Empty selection sets:** graphql-js 16 rejects `{}`, which September 2026 allows (graphql-spec#1227).
- **Directives on directive definitions:** graphql-js 16 rejects `directive @d @x on FIELD` and `extend directive @d @x`.

## Schema coordinates

`SchemaCoordinates.tla` states §2.14: `Parse` uses §2.14's own lexical grammar (no Ignored tokens) and `Resolve` its five resolution algorithms over `TypeSystem.tla`'s schema data. Its properties check, on §2.14's example schema, that every element's coordinate resolves back to it and no two share one. Where §2.14's prose and Asserts disagree, the reference follows the Asserts and the kit passes either reading. graphql-js 16.15 and 17 are graded on `parseSchemaCoordinate` and `resolveASTSchemaCoordinate`.

## Type system and introspection

`TypeSystem.tla` states the §3 type validation rules, including type system extensions, and `Introspection.tla` the `__schema` result §4 requires. `scripts/differential-type-system.mjs` builds 955 schemas (55 by hand, 900 generated) and checks graphql-js's verdicts against `TypeSystem!Verdict` rule by rule, and its introspection against `Introspection!Matches`. Documented differences include:

- neither version rejects a type named like a built-in scalar (`scalar String`), or a directive that uses itself directly or through an argument's type;
- graphql-js 17 validates default values in more places than September 2026 requires;
- graphql-js 16's introspection arguments are `Boolean = false` where September 2025+ has `Boolean!`;
- graphql-js 17 has `FRAGMENT_VARIABLE_DEFINITION`.

Extension rules (and a few others, such as at most one `schema` definition) aren't exercised by the differential; the kit's `schema` area grades them.

## Validation

`Validation.tla` states every §5 rule as an operator, named after the rule and quoting its formal text, that returns its violations. `scripts/differential-validation.mjs` runs each rule alone over about 3,800 documents in graphql-js 16 and 17, about 115,000 cases. Every disagreement must match a documented discrepancy, and each documented discrepancy must still occur. Among them:

- graphql-js 16 throws on `@skip(if: $v)` at a subscription root, and has no Operation Type Existence rule;
- both versions skip `__typename` in SameResponseShape, compare arguments by syntax, require fragments to be reachable from an operation, and reject a nullable OneOf variable even when it has a default.

A second batch runs 593 fragment-arguments documents on graphql-js 17 (about 17,800 cases); nine documented discrepancies explain its 29 disagreements ([fragment-arguments.md](fragment-arguments.md#where-graphql-js-1710-differs)).

## Input coercion and request errors

`Coercion.tla` covers input coercion, `GetOperation`, `CoerceVariableValues`, `CoerceArgumentValues` and `CreateSourceEventStream`, and tells a request error from an execution error. Numbers are stored as decimal digits, so the Int range and a double's range and precision are exact. `scripts/differential-coercion.mjs` runs about 2,000 operations per graphql-js version and checks each response and the arguments each resolver received. Known discrepancies:

- both versions accept the Float literal `1e400` as `Infinity`, and silently round `99999999999999999999`;
- both accept a lone surrogate in a JSON String or ID;
- graphql-js 16 ignores unknown fields in an input object literal.

It also runs 57 fragment-arguments requests on graphql-js 17, which agrees on all of them.

## Scenarios

### Mutations

Three `likePost { likes }` root fields, each nullable or Non-Null. Each reads a counter, writes the counter plus one or raises, then resolves `likes: Int!`. After a Non-Null root field nulls `data`, the executor may skip the remaining fields (as graphql-js does) or keep going; both are checked.

- `noLostUpdates`: the counter equals the number of side effects.
- `responseIsSerial`: each payload reflects the effects before it, plus its own.
- `effectsInDocumentOrder` (`@always`): side effects happen in document order.
- `dataNullIffNonNullRootFailed`: `data` is `null` exactly when a Non-Null root field failed.
- `nothingBeginsAfterDataNulled` (`@always`): when the executor stops, no root field begins after `data` was nulled.

### Subscriptions

`subscription { postLiked { likes title } }` over a source of up to three events, which may then end or throw, consumed with `for await` as graphql-js 17's `mapAsyncIterable` does. Neither source nor client is fair, and the client may unsubscribe at any point. The model follows §6.2.3.2 as September 2026 states it.

- `creationFailureIsRequestError`: a failing subscribe resolver gives `{ errors }`, with no `data` and no stream.
- `responseMatchesOutcome`: each event's response nulls `title` or `data` as null propagation requires.
- `responsesInSourceOrder`: one response per event, in source order.
- `closesOnlyForCause`, `sourceErrorIsRethrown`: `data: null` never ends the stream, and a source error reaches the client.
- `nothingNewAfterUnsubscribe`, `cancelCompletesNormally`: after unsubscribing nothing arrives, not even for an executing event, and the stream completes normally.
- `nothingAfterClose` (`@always`): nothing arrives after the stream closed.
- `everyEventIsAnswered`, `completesOnceSourceEnds`, `sourceIsCleanedUp`, `completesOnceCancelled` (`@leadsTo`): liveness of responses, completion and the source's `return()`.

The kit's `subscription-stream` checks ([conformance.md](conformance.md#subscription-streams)) grade implementations on these properties.

### `@defer`

Incremental delivery, following RFC graphql-spec#1110 and graphql-js 17.1.0, for one operation with a deferred fragment (`Profile`) containing a nested one (`Avatar`), a deferred root fragment (`Stats`), a Non-Null root field, and a field selected both inside and outside a deferred fragment. Every resolver settles in its own step, each `@defer` may be honored or inlined, and `earlyExecution` controls whether deferred work may start before it is announced.

- `dataIsNeverRetracted`, `fieldsOnlyUnderLiveParents`, `nonNullNeverNull`: an error reaching a fragment's boundary fails the fragment instead of nulling data the client already has.
- `fieldsArriveWithTheirFragment`, `fieldsArriveOnce`, `deliveredResultsAreComplete`, `announcedFragmentsArriveLater`: each field arrives exactly once, inline or with its completed fragment.
- `nullDataAnnouncesNothing`, `noOrphanedWork`: work under a nulled object or failed fragment is cancelled and never announced.
- `errorsAreReal`, `errorsAtMostOncePerPath`, `nullsAreExplained`, `failuresAreExplained`: every null is explained by an error whose propagation reaches it.
- `lateExecutionWaitsForPending`: without early execution, deferred work starts only after it is announced.
- `completedWereAnnounced`, `completedAtMostOnce`, `nothingChangesAfterClose`, `streamEventuallyCloses`, `hasNextLeadsToAnotherPayload`: the `pending`/`completed`/`hasNext` protocol is honest, and every stream ends.

### `@stream`

`feed { title items @stream(initialCount: 1) { id name } }` over an async iterator of up to three items. Each `next()` may yield, end, throw or hang, and each item's `name` may fail. Items are `[Item]` or `[Item!]`. The RFC doesn't specify `@stream` execution yet, so execution follows graphql-js 17.1.0.

- `clientHoldsSourcePrefix`: the client's list is an in-order prefix of the source's items; only failed nullable items are `null`.
- `nothingIsRetracted` (`@always`): a failed `[Item!]` item ends the stream with `completed: [{ id, errors }]`, never nulling the delivered list.
- `errorsAreReal`, `oneErrorPerPath`, `nullsAreExplained`: even when items are batched.
- `announcedUnderLiveParent`, `completedWereAnnounced`, `hasNextIsHonest`: the bookkeeping stays consistent.
- `nothingAfterTheEnd` (`@always`): nothing follows a client cancel or `hasNext: false`.
- `announcedStreamCompletes` (`@leadsTo`): every announced stream completes, unless the client cancels or the source hangs.
- `abandonedIteratorIsClosed` (`@leadsTo`): when the stream stops early, the source's `return()` is eventually called. The one case graphql-js 17.1.0 misses ([graphql-js.md](graphql-js.md)) is left out.

## Mutants

A property that no bug can break proves nothing. Each `specs/*.mutants.mjs` lists realistic bugs, 506 over 146 properties, such as:

- nulling a failing Non-Null field instead of its parent;
- filtering errors against the final null set, which drops a mutation's earlier errors;
- ignoring `@skip`;
- running mutation root fields in parallel;
- accepting `00` as an Int;
- missing a fragment cycle through a nested spread;
- dropping an argument's default;
- merging a failed fragment's partial data.

Each mutant names the one property that must catch it, and `npm run check:specs` checks it with only that property enabled. The check fails if any property has no mutant that breaks it. The differentials plant their references' mutants too (`npm run check:mutants`), and graphql-js must disagree with each. See [writing-specs.md](writing-specs.md#mutants) for the format.
