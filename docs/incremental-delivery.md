# Incremental delivery: `@defer` and `@stream` (graphql-spec#1110)

Incremental delivery is a proposal, not part of any release: [graphql-spec#1110](https://github.com/graphql/graphql-spec/pull/1110). A query may defer fragments and stream lists, and the response is then an *incremental stream*: an initial result, then results that add to it.

```graphql
query {
  person {
    ...HomeWorldFragment @defer(label: "homeWorldDefer")
    name
    films @stream(initialCount: 1, label: "filmsStream") { title }
  }
}
```

```json
{"data": {"person": {"name": "Luke", "films": [{"title": "A New Hope"}]}},
 "pending": [{"id": "0", "path": ["person"], "label": "homeWorldDefer"},
             {"id": "1", "path": ["person", "films"], "label": "filmsStream"}],
 "hasNext": true}
{"incremental": [{"id": "0", "data": {"homeWorld": {"name": "Tatooine"}}},
                 {"id": "1", "items": [{"title": "The Empire Strikes Back"}]}],
 "completed": [{"id": "0"}], "hasNext": true}
{"incremental": [{"id": "1", "items": [{"title": "Return of the Jedi"}]}],
 "completed": [{"id": "1"}], "hasNext": false}
```

This repository states the proposal next to September 2026, from two commits of its text:

- **§3, §5 and §7** (the directives, validation, the response format): the branch [`incremental-integration`](https://github.com/graphql/graphql-spec/tree/incremental-integration) at `506e6b2` (2026-11-19), where those sections are reviewed and merged.
- **§6** (execution): the full proposal at [`045e193`](https://github.com/graphql/graphql-spec/pull/1110/commits/045e19363c2b55f127960bd3b5e8072a15b29aec) (2026-10-19), which the integration branch doesn't have yet. [graphql-spec#1234](https://github.com/graphql/graphql-spec/pull/1234) is moving `CollectFields` there; its version collects the same fields.

The edition the kit grades is still September 2026, and nothing here changes a September 2026 verdict:

- `Incremental.tla` extends `Reference.tla` and changes none of its operators. With no directive acted on, its result is `Reference!ExecuteQuery` (`IncrementalIgnored.tla` checks that on every fixture, for every set of outcomes its resolvers may have produced);
- the validation rules are behind a proposals switch (`RulesWith`, `CheckWith`, `IsValidWith`), and with it off every rule is September 2026's, also for a schema that defines a `@defer` or `@stream` of its own;
- the kit runs the proposal's fixtures only for an adapter that claims `incremental-defer` or `incremental-stream`, and reports what they find under two informational checks.

When the proposal's text changes, the modules below change with it. Each quotes the sentence it follows.

## What is stated, and where

| Part of the proposal | Module | How it is checked |
| --- | --- | --- |
| §6 execution of `@defer`: `CollectFields` with defer usages and the visited fragment state, `CollectSubfields`, `GetFilteredDeferUsageSet`, `BuildExecutionPlan`, execution groups | `Incremental.tla`: `CollectIn`, `FilteredUsages`, `Mine`, `InitialResult`, `GroupResult` | 80 streams in `IncrementalVectors.tla`, six properties, and 54 mutants (`incremental.mutants.mjs`). `IncrementalIgnored.tla`: with nothing acted on it is `Reference!ExecuteQuery`, on all 46 fixtures and 9,712 sets of resolver outcomes, with three more mutants |
| §3 `@stream`: `initialCount`, `if`, "only the outermost list is streamed" | `Incremental.tla`: `StreamsAt`, `InitialItems`, `ItemResult` | The same vectors and mutants |
| §7 response format: pending notices, incremental object and list results, `subPath` and the longest-path rule, completion notices, `hasNext` | `Incremental.tla`: `StreamClauses`, 16 named clauses | The same, with a mutant that turns each clause off |
| §5 validation: `HasNoOverlappingStreams` in Field Selection Merging, and the four new rules (Defer And Stream Directives Are Used On Valid Root Field, … In Valid Operations, Defer And Stream Directive Labels Are Unique, Stream Directives Are Used On List Fields) | `Validation.tla`, "Incremental delivery" | 95 example documents, the proposal's own among them, and two more properties: whole documents with the switch off and on, and every September 2026 vector unchanged with it on. 64 mutants (`validation-incremental-delivery.mutants.mjs`). A differential against graphql-js 17.1.0: 2,432 generated documents, 64 negative controls |
| §3 the directive definitions, which an implementation "may provide" | `Validation.tla` (`WithIncrementalDelivery`), and `Introspection.tla`: `IncrementalDeliveryBuiltins`, a profile in which a service returns both, either or neither | The differential compares the definitions with graphql-js 17's. One property and four mutants in `IntrospectionVectors.tla` |
| The proposal's own examples (Appendix E) | `IncrementalVectors.tla`: `ProposalExamplesHold`, on the fixtures `deferStream` and `deferOverlap` | Example 2 is valid as printed, and so is the alternative its text names. Example 1 as printed breaks `pendingCompleted` (gap 3 below) |
| An implementation | The kit's execution area: capabilities `incremental-defer` and `incremental-stream`, INFO checks `incrementalDefer` and `incrementalStream`, messages `update` and `done` ([conformance.md](conformance.md#incremental-delivery)) | graphql-js 17.1.0: 24,414 runs of the 15 fixtures, 8,169 of them incremental streams with 18,275 results in all, 2,277 distinct cases, all passing. 40 negative controls and a report control |

`specs/defer.ts` and `specs/stream.ts` are older and different: step-by-step models of one fixed operation each, following graphql-js 17.1.0, with liveness and cancellation. They aren't checked against `Incremental.tla`.

## How a stream is judged

The proposal lets a service ignore any directive ("GraphQL clients must be able to process a response that ignores individual `@defer` and/or `@stream` directives"), and it doesn't say when results are sent. So there is no one expected stream to compare with. `Incremental.tla` instead says whether a stream an observer saw is one the proposal allows:

1. **What the service acted on is read off the stream.** A pending notice says the service "has chosen to incrementally deliver data associated with a `@defer` or `@stream` directive", and no notice means it didn't. So the plan is the set of notices, each matched to its directive by label and path, and for a streamed list the number of items that came with the list.
2. **Given the plan, §6 fixes each piece of data.** Field collection gives every field its defer usage. `BuildExecutionPlan` splits each object's fields into those executed now and one execution group per set of usages. The initial result, each execution group and each streamed item is then completed as `Reference.tla` completes a response, with errors stopping where the piece's data stops.
3. **Every result is checked against those**, with the resolvers that had settled when it arrived, and against the bookkeeping §7 asks for. [conformance.md](conformance.md#incremental-delivery) lists the clauses.

A directive without a notice is treated as ignored, wherever it is. That is sound for a fragment the service did defer but never announced, because its parent failed or was nulled: with or without that fragment's fields, the parent fails or is nulled the same way, and errors raised under a null may be dropped.

## Not covered

- **Mutations and subscriptions.** The fixtures use the directives in queries only. `CollectFields`' "If this execution is for a subscription operation, raise an execution error" isn't modelled.
- **A source of items over time.** A fixture's list has a known length, and its items settle one by one. A source that fails, never ends or is closed, and a client that cancels, are in `specs/stream.ts` only.
- **`initialCount` below 0** ("An execution error will be raised"), a variable `initialCount`, and a list of lists with `@stream`.
- **An executor.** `specs/execution.ts` ignores the directives, which a service may, and doesn't run the 15 fixtures that use them: to it they are ordinary queries. So `Incremental.tla` is checked by its vectors and mutants and against graphql-js through the kit, not against a model that produces streams under every schedule.
- **When results are sent.** Whether a nested fragment's notice waits for its parent, whether a fragment's data comes all at once, and early execution aren't graded: the text doesn't say (gap 1).
- **Other areas.** The kit's `parse`, `validate`, `coerce`, `schema` and `introspect` areas have no vectors for the proposal, so an implementation's validation of it isn't graded. Only graphql-js 17's is compared, by the differential.
- **`TypeSystem.tla`.** Its built-in tables serve directives applied in SDL, and neither directive has a type system location.
- **Both proposals in validation.** Fragment arguments and incremental delivery switched on together aren't examined there.
- **Other implementations.** Only the graphql-js adapter claims the capabilities.

## Readings

1. **A piece of data is a whole execution group.** `ExecuteExecutionGroup` returns a group's data and errors together, so an incremental object result holds whole groups: several are allowed in one result (§7: it "may be used to deliver data for response fields that were contained in more than one deferred fragment"), part of one isn't.
2. **A failed group fails every fragment it belongs to.** When an error leaves a group's data, each fragment whose usage the group has is completed with errors, and each completion notice reports it. So one error may appear in two completion notices, and `errorPathsUnique` is about the initial result and the incremental results together, and about each completion notice on its own.
3. **A completion with errors names a cause.** `completed[].errors` must hold an error whose propagation failed the group or the item, and only errors raised in what failed. Not every such error: `Reference.tla` is as strict about the errors behind a null.
4. **A fragment is complete when every group it is in, at every object the client has, is delivered.** A group at an object the client doesn't have (its parent was nulled) isn't waited for.
5. **A notice may come at any time its position is with the client**: the object for a `@defer`, the list for a `@stream`, by the end of the notice's own result. graphql-js announces a nested fragment only when its parent completes; a service that announces it earlier isn't wrong by the text.
6. **A stream fails on the next item or a later one.** An error that leaves a Non-Null item fails the stream ("the incremental list result is considered failed and should not be included"). The service needn't have delivered the items before it first, as §6.3.3 lets siblings of a failed position be abandoned.
7. **A list no longer than what came with it** may have a pending notice, completed with no items, or none. graphql-js announces it when the list is exactly `initialCount` long and not when it is shorter.
8. **A fragment with nothing of its own isn't announced** by the algorithm (`ExecuteExecutionPlan` announces the fragments "incrementally completed by" a task, and it has none). A notice for one anyway is accepted, and completed without data.
9. **`if`.** A `@defer` or `@stream` is off when its `if` is `false` or a variable whose value is `false`, as `CollectFields` says. A variable with no value, or null, leaves it on (gap 6).
10. **With fragment arguments.** The `if` of a directive inside a fragment reads the fragment's variables first, as `@skip` and `@include` do in [graphql-spec#1081](fragment-arguments.md). Neither proposal mentions the other (gap 9). The fixture `deferFragmentArguments` defers one fragment under `me` and not under `viewer`.
11. **Each result is judged with what had settled when it arrived.** Data sent before its resolvers settled breaks `complete`, even if they later settle to the same thing.
12. **In a subscription, a directive must be one that can be turned off.** The Valid Operations rule is read as its name and explanatory text have it: `if: false` and `if: $v` pass, `if: true` and no `if` fail. Its formal text says the opposite (gap 10), and that reading is kept beside the rule as `DeferAndStreamDirectivesAreUsedInValidOperationsAsWritten`.
13. **The stream check stands outside the parent-types "If".** `HasNoOverlappingStreams` is asked of every pair of fields of one response name in a set, also on two different object types, but not of the fields below such a pair, which are never a merged set (gap 13).

## Gaps in the proposal's text

In execution and the response format:

1. **`CreateWorkQueue` isn't defined.** `YieldIncrementalResults` calls it and reads `GROUP_VALUES`, `GROUP_SUCCESS`, `GROUP_FAILURE`, `STREAM_VALUES`, `STREAM_SUCCESS`, `STREAM_FAILURE` and `WORK_QUEUE_TERMINATION` from it, and nothing produces them. So the text doesn't say when a fragment is released as pending, whether a child fragment waits for its parent, whether a group's values may be sent before its fragment completes, or what happens to a fragment's other groups when one fails.
2. **`@stream` isn't executed.** `CompleteListValue` completes every item, and the `streams` lists are passed along and never added to. `initialCount`, "only the outermost list is streamed" and the error for a negative count are in §3's prose only. The PR's description says so ("`@stream` will be added soon").
3. **Appendix E, Example 1 never completes its stream.** Its last result is `{"hasNext": false}`, with no completion notice for id `"1"`, though `STREAM_SUCCESS` appends one. And §7 has no sentence that requires it: a pending notice only says clients "should expect the associated data". Suggested: add `"completed": [{"id": "1"}]` to the example's last result, and to "Incremental Completion Notice": "Every incremental pending notice must be followed, in the same or a later result of the incremental stream, by exactly one incremental completion notice with its id." (The example's first update result also lacks a comma after its `completed` entry.)
4. **What `fieldWork` is when a field raises.** `ExecuteCollectedFields` reads "{responseValue} and {fieldWork}" from `ExecuteField`. When `ExecuteField` raises an execution error that is handled at that field, so that its position is null (§6.4.4), the text doesn't say what `fieldWork` is. It has to be empty: the fragments and streams collected under the field are at positions the client won't have. graphql-js drops them, and for `{ me { id ... @defer { name } } }` with an error at `id` answers with one execution result. The reference agrees: a pending notice's position must be with the client (`pendingKnown`).
5. **"A parent response position".** §7 says an incremental object result failed if errors "propagated to a parent response position of the incremental object result's response position". That position is the object the fields are added to, and an error in a Non-Null deferred field propagates to it, not to a parent of it. Read literally, such an error doesn't fail the result, which would then have to null an object the client already has. The list result's sentence has it right: "propagate to the response position of the incremental list result ... or a parent response position".
6. **`if` with null.** `CollectFields` defers unless the `if` is "false" or "a variable in variableValues with the value false", so a variable that is null defers. But the argument is `Boolean! = true`, and `CoerceArgumentValues` would raise for null. graphql-js raises, at the field whose sub-selection has the fragment. This is the same question as `@skip` and `@include` with null ([spec-gaps.md](spec-gaps.md), item 30).
7. **`hasNext` in an update result.** "The value of hasNext must be true for all but the last response in the incremental stream. Otherwise, hasNext must be true." The second sentence means false.
8. **`extensions` inside the stream's maps.** "Additional Entries" forbids entries "other than those described above" in "any of the maps described in the Response section (with the exception of extensions)". Pending notices, incremental results and completion notices list no `extensions` entry, so one there is forbidden, unless the exception means the entry and not the map. graphql-js's incremental results may have one. The kit doesn't count it.
9. **The fragment arguments proposal.** Both proposals rewrite `CollectFields`' fragment spread branch, and both add a *field detail*, with different contents. Together they need a field detail of `{field, fragmentVariables, deferUsage}`, a visited fragment state that the other proposal's spread pair check can still rely on, and an `if` read through `GetScopedVariableValues`.
In validation:

10. **"{argumentValue} must not be the boolean value {false}."** In "Defer And Stream Directives Are Used In Valid Operations" this forbids `@defer(if: false)` in a subscription and allows `@defer(if: true)`, the opposite of the rule's explanatory text ("they must be disabled using an `if` argument"). It means `{true}`.
11. **"Let {fragmentSelectionSet} be the selection set of {selection}."** In the fragment spread branch of both `ForbidDeferStream` and `ForbidUnconditionalDeferStream`. A fragment spread has no selection set: it means `{fragment}`.
12. **`ForbidDeferStream` differs between the two versions.** The integration branch puts "{selection} must not provide the `@defer` directive" before the visited-fragments check for a fragment spread, and the full proposal after it. After it, `...F ...F @defer` passes and `...F @defer ...F` doesn't. This repository follows the integration branch.
13. **Where `HasNoOverlappingStreams` is asked.** It sits outside the parent-types "If", so `... on Dog { friends @stream } ... on Cat { friends }` is invalid, while the same pair one level down, under a field of each type, is never compared. Either move it inside the "If", or ask it in `SameResponseShape`'s recursion too.
14. **`HasNoOverlappingStreams` has no explanatory text.** Two identical `@stream` fields can't merge, and `@stream(if: false)` counts as a stream. §5.3.2 got no paragraph or example for either.
15. **The labels example isn't valid.** `pets @stream(label: "petStream")` is at the query root, the example schema's `Query` has no `pets`, and the block is tagged as a checked example.
16. **"For every `@defer` and `@stream` {directive} in the document".** Labels must be unique across operations, though a request runs one. The text doesn't say that is intended.
17. **"The unwrapped nullable type of {adjacent}".** {adjacent} is an AST node, and need not be a field. Suggested: "If {adjacent} is not a Field, continue. Let {fieldType} be the return type of its field definition."
18. **The names aren't reserved.** The rules find the directives by name, so a schema with a `@stream` of its own, on a service that doesn't provide the built-in, is still subject to them. And no type system rule states "must conform to the requirements defined in this specification".
19. **"Used On Valid Root Field".** The algorithm forbids `@defer` on a fragment at the root, whatever its `if`, and `@stream` on a root field. The title and text speak of root fields only.

## Where graphql-js 17.1.0 differs

In execution:

| | The text | graphql-js 17.1.0 |
| --- | --- | --- |
| `... @defer(if: $v)` with `$v` null | Deferred (gap 6) | An execution error at the enclosing field |

That doesn't reach the kit: no fixture gives `if` a null. On everything the fixtures do reach, graphql-js 17.1.0 passes.

In validation, where `scripts/differential-validation.mjs` documents each of the first eight as a discrepancy, with the cases that witness it:

| Rule | graphql-js 17.1.0 |
| --- | --- |
| Valid Root Field | Checks the visited fragments before a spread's `@defer` (the full proposal's order, gap 12), so `mutation { ...F ...F @defer }` passes |
| Valid Root Field | Doesn't look for `@defer` on a spread of an undefined fragment |
| Valid Operations | Rejects `if: null` and any other literal that isn't a Boolean; by the reading above those pass this rule and fail §5.6.1 |
| Valid Operations | Doesn't pass over a selection with `@include` and no `if`, though it does one with a bare `@skip` |
| Labels Are Unique | Reports any label that isn't a String literal as "not static" and doesn't compare it; the text excludes only variables |
| Labels Are Unique | Doesn't report a second `label: $l` as a duplicate too |
| List Fields | Checks a `@stream` on a fragment against the enclosing field: `{ user { ... @stream { id } } }` reports `User.user` |
| Field Selection Merging | Compares streams below fields on two different object types; the text never does (gap 13) |
| Valid Operations | Follows the explanatory text, so it is the opposite of the formal text as written (gap 10) |
| Valid Root Field | Skips the rule when the schema has no root type for the operation |
| All five | Applies them to any directive named `defer` or `stream`, so a September 2026 schema with its own `@stream` gets them (gap 18) |
| Valid Operations, Labels | With two `@skip` directives or two `label` arguments, reads the first |

The last four were found by reading its source, not by the differential.
