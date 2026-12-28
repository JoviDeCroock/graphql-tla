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
- **§6** (execution): the full proposal at [`045e193`](https://github.com/graphql/graphql-spec/pull/1110/commits/045e19363c2b55f127960bd3b5e8072a15b29aec) (2026-10-19), which the integration branch doesn't have yet. [graphql-spec#1234](https://github.com/graphql/graphql-spec/pull/1234) is moving `CollectFields` there. Its version collects the same fields for a query, read with one thing it leaves out: its plain-spread branch says "Add {null} to {visitedDeferSet}" without the full proposal's "Let {fragmentDeferUsage} be {undefined}". It also looks at the visited fragments, and raises for a deferred spread in a subscription, before it asks whether the fragment exists and its type applies, where the full proposal asks that first.

The edition the kit grades is still September 2026, and nothing here changes a September 2026 verdict:

- `Incremental.tla` extends `Reference.tla` and changes none of its operators. With no directive acted on, its result is `Reference!ExecuteQuery` (`IncrementalIgnored.tla` checks that on every fixture, for every set of outcomes its resolvers may have produced);
- the validation rules are behind a proposals switch (`RulesWith`, `CheckWith`, `IsValidWith`), and with it off every rule is September 2026's, also for a schema that defines a `@defer` or `@stream` of its own;
- the kit runs the proposal's fixtures only for an adapter that claims `incremental-defer` or `incremental-stream`, and reports what they find under two informational checks.

When the proposal's text changes, the modules below change with it. Each quotes the sentence it follows.

## What is stated, and where

| Part of the proposal | Module | How it is checked |
| --- | --- | --- |
| §6 execution of `@defer`: `CollectFields` with defer usages and the visited fragment state, `CollectSubfields`, `GetFilteredDeferUsageSet`, `BuildExecutionPlan`, execution groups | `Incremental.tla`: `CollectIn`, `FilteredUsages`, `Mine`, `InitialResult`, `GroupResult` | 115 streams in `IncrementalVectors.tla`, six properties, and 71 mutants (`incremental.mutants.mjs`). `IncrementalIgnored.tla`: with nothing acted on it is `Reference!ExecuteQuery`, on all 51 fixtures and 10,295 sets of resolver outcomes, with three more mutants |
| §3 `@stream`: `initialCount`, `if`, "only the outermost list is streamed" | `Incremental.tla`: `StreamsAt`, `InitialItems`, `ItemResult` | The same vectors and mutants |
| §7 response format: pending notices, incremental object and list results, `subPath` and the longest-path rule, completion notices, `hasNext` | `Incremental.tla`: `StreamClauses`, 16 named clauses | The same, with a mutant that turns each clause off |
| §5 validation: `HasNoOverlappingStreams` in Field Selection Merging, and the four new rules (Defer And Stream Directives Are Used On Valid Root Field, … In Valid Operations, Defer And Stream Directive Labels Are Unique, Stream Directives Are Used On List Fields) | `Validation.tla`, "Incremental delivery" | 95 example documents, the proposal's own among them, and two more properties: whole documents with the switch off and on, and every September 2026 vector unchanged with it on. 65 mutants (`validation-incremental-delivery.mutants.mjs`). A differential against graphql-js 17.1.0: 2,432 generated documents, 62 negative controls |
| §3 the directive definitions, which an implementation "may provide" | `Validation.tla` (`WithIncrementalDelivery`), and `Introspection.tla`: `IncrementalDeliveryBuiltins`, a profile in which a service returns both, either or neither | The differential compares the definitions with graphql-js 17's: each argument's name and type, whether it has a default, and the locations. The defaults' values are in the `IntrospectionVectors.tla` property. One property and five mutants in `IntrospectionVectors.tla` |
| The proposal's own examples (Appendix E) | `IncrementalVectors.tla`: `ProposalExamplesHold`, on the fixtures `deferStream` and `deferOverlap` | Example 2 is valid as printed, and so is the alternative its text names. Example 1 as printed breaks `pendingCompleted` (gap 3 below) |
| An implementation | The kit's execution area: capabilities `incremental-defer` and `incremental-stream`, INFO checks `incrementalDefer` and `incrementalStream`, messages `update` and `done` ([conformance.md](conformance.md#incremental-delivery)) | graphql-js 17.1.0: 30,842 runs of the 19 fixtures, 10,574 of them incremental streams with 24,138 results in all, 2,710 distinct cases, all passing. 68 negative controls and three report controls |

`specs/defer.ts` and `specs/stream.ts` are older and different: step-by-step models of one fixed operation each, following graphql-js 17.1.0, with liveness and cancellation. They aren't checked against `Incremental.tla`.

## How a stream is judged

The proposal lets a service ignore any directive ("GraphQL clients must be able to process a response that ignores individual `@defer` and/or `@stream` directives"), and it doesn't say when results are sent. So there is no one expected stream to compare with. `Incremental.tla` instead says whether a stream an observer saw is one the proposal allows:

1. **What the service acted on is read off the stream.** A pending notice says the service "has chosen to incrementally deliver data associated with a `@defer` or `@stream` directive", and no notice means it didn't. So the plan is the set of notices, each matched to its directive by label and path, and for a streamed list the number of items that came with the list.
2. **Given the plan, §6 fixes each piece of data.** Field collection gives every field its defer usage. `BuildExecutionPlan` splits each object's fields into those executed now and one execution group per set of usages. The initial result, each execution group and each streamed item is then completed as `Reference.tla` completes a response, with errors stopping where the piece's data stops.
3. **Every result is checked against those**, with the resolvers that had settled when it arrived, and against the bookkeeping §7 asks for. [conformance.md](conformance.md#incremental-delivery) lists the clauses.

A directive without a notice is treated as ignored, wherever it is. That is sound for a fragment the service did defer but never announced, because its parent failed or was nulled: with or without that fragment's fields, the parent fails or is nulled the same way, and errors raised under a null may be dropped. It is also sound for a fragment that is deferred and has nothing of its own to announce, with one thing to allow for: such a fragment still makes a defer usage of every `@defer` inside it, so a directive inside it may be announced once more than the notices alone explain (reading 15).

## Not covered

- **Mutations and subscriptions.** The fixtures use the directives in queries only. `CollectFields`' "If this execution is for a subscription operation, raise an execution error" isn't modelled.
- **A source of items over time.** A fixture's list has a known length, and its items settle one by one. A source that fails, never ends or is closed, and a client that cancels, are in `specs/stream.ts` only.
- **`initialCount` below 0** ("An execution error will be raised") and a variable `initialCount`.
- **Two `@defer`s without a label at one position.** A directive is known here by its label and position, so two unlabelled ones on one object would be one. `scripts/generate-fixtures.mjs` refuses a fixture with more than one unlabelled `@defer`, or more than one unlabelled `@stream`. For the same reason a notice with `"label": ""` is read as one without a label.
- **An executor.** `specs/execution.ts` ignores the directives, which a service may, and doesn't run the 19 fixtures that use them: to it they are ordinary queries. So `Incremental.tla` is checked by its vectors and mutants and against graphql-js through the kit, not against a model that produces streams under every schedule.
- **When results are sent.** Whether a nested fragment's notice waits for its parent, whether a fragment's data comes all at once, and early execution aren't graded: the text doesn't say (gap 1).
- **Other areas.** The kit's `parse`, `validate`, `coerce`, `schema` and `introspect` areas have no vectors for the proposal, so an implementation's validation of it isn't graded. Only graphql-js 17's is compared, by the differential.
- **`TypeSystem.tla`.** Its built-in tables serve directives applied in SDL, and neither directive has a type system location. So `extend directive @stream @tag`, on a service that provides `@stream`, is still an extension of a directive that isn't defined there.
- **Streams more than six fields deep.** Field Selection Merging stops comparing there (`MergeFuel`, as it did before the proposal), so two fields that overlap in `@stream` only seven merged sets down are accepted.
- **A `@defer` or `@stream` on a type system definition** in a document that also has operations. "For every `@defer` and `@stream` {directive} in the document" counts its label; the documents here keep only their executable definitions' directives, and such a document is invalid anyway (§5.1.1).
- **Both proposals in validation.** Fragment arguments and incremental delivery switched on together aren't examined there.
- **Other implementations.** Only the graphql-js adapter claims the capabilities.

## Readings

1. **A piece of data is a whole execution group.** `ExecuteExecutionGroup` returns a group's data and errors together, so an incremental object result holds whole groups, and part of one isn't sent. Several groups may share one result, when its notice is one each of them may come under: §7 only says a result "may be used to deliver data for response fields that were contained in more than one deferred fragment", which is one group of two fragments, and doesn't forbid more. Their keys are then in the order of the object's collected fields. A result has at least one field, and none the client already has: it delivers "additional response fields".
2. **A failed group fails every fragment it belongs to.** When an error leaves a group's data, each fragment whose usage the group has is completed with errors, and each completion notice reports it. When the object the group is at is nulled, the failure may go unreported, as an error under a null may, but the fragments must agree: if one reports it, none of the others completes without errors. (A stream where all of them complete without errors before the object is nulled passes too, though a group had failed by then. The check doesn't look for that.) So one error may appear in two completion notices, and `errorPathsUnique` is about the initial result and the incremental results together, and about each completion notice on its own.
3. **A completion with errors names a cause.** `completed[].errors` must hold an error whose propagation failed the group or the item, and only errors raised in what failed. Not every such error, and not only causes: an error of a nullable field of the failed group may be listed beside the one that failed it, as `Reference.tla` lets the errors under a null be reported or dropped. (`GROUP_FAILURE` and `STREAM_FAILURE` build "a list containing {error}", the one error; graphql-js sends that.)
4. **A fragment is complete when every group it is in, at every object the client has, is delivered.** A group at an object the client never gets (its parent was nulled, or the fragment that brings it failed) isn't waited for. One at an object that comes later is: nothing can bring a fragment's data once its notice is completed, so a fragment whose data goes in an object another fragment brings (the fixture `deferLate`) can't be completed before that object is there. Nor before the data itself is, when a third fragment has the same data and sends it under its own id (`deferLateShared`). A failure needn't wait: a fragment may be completed with errors before the object is there, or though it never comes, once what failed has settled. None of the fragment's data is sent, and the service can't know what becomes of the object.
5. **A notice may come at any time its position is with the client**: the object for a `@defer`, the list for a `@stream`, by the end of the notice's own result. graphql-js announces a nested fragment only when its parent completes; a service that announces it earlier isn't wrong by the text.
6. **A stream fails on the next item or a later one.** An error that leaves a Non-Null item fails the stream ("the incremental list result is considered failed and should not be included"). The service needn't have delivered the items before it first, as §6.3.3 lets siblings of a failed position be abandoned.
7. **A list no longer than what came with it** may have a pending notice, completed with no items, or none. graphql-js announces it when the list is exactly `initialCount` long and not when it is shorter.
8. **A fragment with nothing of its own isn't announced** by the algorithm (`ExecuteExecutionPlan` announces the fragments "incrementally completed by" a task, and it has none). A notice for one anyway is accepted, and completed without data, when one of its fields was collected, which then also belongs to something that isn't deferred. A fragment whose every field is skipped has no field to carry its usage, and a notice for it breaks `pendingKnown`.
9. **`if`.** A `@defer` or `@stream` is off when its `if` is `false` or a variable whose value is `false`, as `CollectFields` says. A variable with no value, or null, leaves it on (gap 6).
10. **With fragment arguments.** The `if` of a directive inside a fragment reads the fragment's variables first, as `@skip` and `@include` do in [graphql-spec#1081](fragment-arguments.md). Neither proposal mentions the other (gap 9). The fixture `deferFragmentArguments` defers one fragment under `me` and not under `viewer`.
11. **Each result is judged with what had settled when it arrived.** Data sent before its resolvers settled breaks `complete`, even if they later settle to the same thing.
12. **In a subscription, a directive must be one that can be turned off.** The Valid Operations rule is read as its name and explanatory text have it: `if: false` and `if: $v` pass, `if: true` and no `if` fail. Its formal text says the opposite (gap 13), and that reading is kept beside the rule as `DeferAndStreamDirectivesAreUsedInValidOperationsAsWritten`.
13. **The stream check stands outside the parent-types "If".** `HasNoOverlappingStreams` is asked of every pair of fields of one response name in a set, also on two different object types, but not of the fields below such a pair, which are never a merged set (gap 16).
14. **Every pending notice is completed.** `pendingCompleted` asks for a completion notice for each pending notice by the end of the stream. No sentence of §7 says so (gap 3); it is what §6's `GROUP_SUCCESS`, `GROUP_FAILURE`, `STREAM_SUCCESS` and `STREAM_FAILURE` do.
15. **One `@defer` reached through several defer usages** may be announced once for each, or once (gap 12). A usage counts whether or not its parent was announced. The fixture `deferRevisit` has one with two.
16. **An id is any string.** `EnsureID` gives the decimal numbers from 0; §7 asks for a string that is unique in the stream, and that is what is checked.

## Gaps in the proposal's text

In execution and the response format:

1. **`CreateWorkQueue` isn't defined.** `YieldIncrementalResults` calls it and reads `GROUP_VALUES`, `GROUP_SUCCESS`, `GROUP_FAILURE`, `STREAM_VALUES`, `STREAM_SUCCESS`, `STREAM_FAILURE` and `WORK_QUEUE_TERMINATION` from it, and nothing produces them. So the text doesn't say when a fragment is released as pending, whether a child fragment waits for its parent, whether a group's values may be sent before its fragment completes, or what happens to a fragment's other groups when one fails.
2. **`@stream` isn't executed.** `CompleteListValue` completes every item, and the `streams` lists are passed along and never added to. `initialCount`, "only the outermost list is streamed" and the error for a negative count are in §3's prose only. The PR's description says so ("`@stream` will be added soon").
3. **Appendix E, Example 1 leaves out its stream's completion notice.** Its last result is `{"hasNext": false}`, with no completion notice for id `"1"`, though `STREAM_SUCCESS` appends one. And §7 has no sentence that requires it: a pending notice only says clients "should expect the associated data". Suggested: add `"completed": [{"id": "1"}]` to the example's last result, and to "Incremental Completion Notice": "Every incremental pending notice must be followed, in the same or a later result of the incremental stream, by exactly one incremental completion notice with its id." (The example's first update result also lacks a comma after its `completed` entry, and Example 2's text puts `firstName` in `HomeWorldFragment`, where the query has it in `NameAndHomeWorldFragment`.)
4. **What `fieldWork` is when a field raises.** `ExecuteCollectedFields` reads "{responseValue} and {fieldWork}" from `ExecuteField`. When `ExecuteField` raises an execution error that is handled at that field, so that its position is null (§6.4.4), the text doesn't say what `fieldWork` is. It has to be empty: the fragments and streams collected under the field are at positions the client won't have. graphql-js drops them, and for `{ me { id ... @defer { name } } }` with an error at `id` answers with one execution result. The reference agrees: a pending notice's position must be with the client (`pendingKnown`).
5. **"A parent response position".** §7 says an incremental object result failed if errors "propagated to a parent response position of the incremental object result's response position". That position is the object the fields are added to, and an error in a Non-Null deferred field propagates to it, not to a parent of it. Read literally, such an error doesn't fail the result, which would then have to null an object the client already has. The list result's sentence has it right: "propagate to the response position of the incremental list result ... or a parent response position". "Incremental Completion Notice" has the same "a parent response position" for both.
6. **`if` with null.** `CollectFields` defers unless the `if` is "false" or "a variable in variableValues with the value false", so a variable that is null defers. But the argument is `Boolean! = true`, which null isn't a value of, and `CollectFields` reads the directive's `if` itself: no step coerces a directive's arguments, as `CoerceArgumentValues` does a field's. graphql-js raises, at the field whose sub-selection has the fragment. This is the same question as `@skip` and `@include` with null ([spec-gaps.md](spec-gaps.md), item 30).
7. **`hasNext` in an update result.** "The value of hasNext must be true for all but the last response in the incremental stream. Otherwise, hasNext must be true." The second sentence means false.
8. **`extensions` inside the stream's maps.** "Additional Entries" forbids entries "other than those described above" in "any of the maps described in the Response section (with the exception of extensions)". Pending notices, incremental results and completion notices list no `extensions` entry, so one there is forbidden, unless the exception means the entry and not the map. graphql-js's incremental results may have one. The kit doesn't count it, but asks that it be a map.
9. **The fragment arguments proposal.** Both proposals rewrite `CollectFields`' fragment spread branch, and both add a *field detail*, with different contents. Together they need a field detail of `{field, fragmentVariables, deferUsage}`, a visited fragment state that the other proposal's spread pair check can still rely on, and an `if` read through `GetScopedVariableValues`.
10. **`ExecuteField` appends the field's name to `path`.** "Let {fieldName} be the field name of {field}. Append {fieldName} to {path}." §7's response position wants the response name: "If a path segment is associated with an aliased field it must use the aliased name". For `viewer: me { ... @defer { name } }` the pending notice's path is `["viewer"]`.
11. **`GetPendingEntry` is called before its ids exist.** `YieldIncrementalResults` calls it for the initial result, and it calls `EnsureID`, which reads `idMap` and `nextID`. Those are created later, inside `MapIncrementalWorkEventsToResponseEvent`, and the two have to be the same map for an id of the initial result to mean the same in an update.
12. **One `@defer` can be announced twice at one position, with one label.** `CollectFields` skips a spread only when its fragment was visited outside every `@defer`, so in `{ me { ...F @defer(label: "y") ...F } }` with `fragment F on User { id ... @defer(label: "x") { name } }`, F's inner `@defer` gets two defer usages, one with parent `y` and one with none, and so two deferred fragments. Both are announced at `["me"]` with the label `"x"`: graphql-js 17.1.0 does that. §7 gives the label to "differentiate the incremental pending notices for different deferred fragments at the same response position", which it can't do here. Either the two usages are one deferred fragment, or the text should say a client may see the same label and path twice.

In validation:

13. **"{argumentValue} must not be the boolean value {false}."** In "Defer And Stream Directives Are Used In Valid Operations" this forbids `@defer(if: false)` in a subscription and allows `@defer(if: true)`, the opposite of the rule's explanatory text ("they must be disabled using an `if` argument"). It means `{true}`.
14. **"Let {fragmentSelectionSet} be the selection set of {selection}."** In the fragment spread branch of both `ForbidDeferStream` and `ForbidUnconditionalDeferStream`. A fragment spread has no selection set: it means `{fragment}`.
15. **`ForbidDeferStream` differs between the two versions.** The integration branch puts "{selection} must not provide the `@defer` directive" before the visited-fragments check for a fragment spread, and the full proposal after it. After it, `...F ...F @defer` passes and `...F @defer ...F` doesn't. This repository follows the integration branch.
16. **Where `HasNoOverlappingStreams` is asked.** It sits outside the parent-types "If", so `... on Dog { friends @stream } ... on Cat { friends }` is invalid, while the same pair one level down, under a field of each type, is never compared. Either move it inside the "If", or ask it in `SameResponseShape`'s recursion too.
17. **`HasNoOverlappingStreams` has no explanatory text.** Two identical `@stream` fields can't merge, and `@stream(if: false)` counts as a stream. §5.3.2 got no paragraph or example for either.
18. **The labels example isn't valid.** `pets @stream(label: "petStream")` is at the query root, the example schema's `Query` has no `pets`, and the block is tagged as a checked example.
19. **"For every `@defer` and `@stream` {directive} in the document".** Labels must be unique across operations, though a request runs one. §3 says the same ("unique across all `@defer` and `@stream` directives in the document"), so it is meant; neither says why two operations may not share a label.
20. **"The unwrapped nullable type of {adjacent}".** {adjacent} is an AST node, and need not be a field. Suggested: "If {adjacent} is not a Field, continue. Let {fieldType} be the return type of its field definition."
21. **The names aren't reserved.** The rules find the directives by name, so a schema with a `@stream` of its own, on a service that doesn't provide the built-in, is still subject to them. §3.13 does say a provided `@defer` or `@stream` "must conform to the requirements defined in this specification", and calls custom the directives "beyond those defined in this document", so such a schema is already at odds with the prose. What is missing is a schema validation rule to apply it, and a word on schemas that used the names before.
22. **"Used On Valid Root Field".** The algorithm forbids `@defer` on a fragment at the root, whatever its `if`, and `@stream` on a root field. The title speaks of root fields only; the rule's example does show a deferred fragment at the root as invalid. An editorial point.

## Where graphql-js 17.1.0 differs

In execution:

| | The text | graphql-js 17.1.0 |
| --- | --- | --- |
| `... @defer(if: $v)` with `$v` null | Deferred (gap 6) | An execution error at the enclosing field |

That doesn't reach the kit: no fixture gives `if` a null. On everything the fixtures do reach, graphql-js 17.1.0 passes.

In validation, where `scripts/differential-validation.mjs` documents each of the first eight as a discrepancy, with the cases that witness it:

| Rule | graphql-js 17.1.0 |
| --- | --- |
| Valid Root Field | Checks the visited fragments before a spread's `@defer` (the full proposal's order, gap 15), so `mutation { ...F ...F @defer }` passes |
| Valid Root Field | Doesn't look for `@defer` on a spread of an undefined fragment |
| Valid Operations | Rejects `if: null` and any other literal that isn't a Boolean; by the reading above those pass this rule and fail §5.6.1 |
| Valid Operations | Doesn't pass over a selection with `@include` and no `if`, though it does one with a bare `@skip` |
| Labels Are Unique | Reports any label that isn't a String literal as "not static" and doesn't compare it; the text excludes only variables |
| Labels Are Unique | Doesn't report a second `label: $l` as a duplicate too |
| List Fields | Checks a `@stream` on a fragment against the enclosing field: `{ user { ... @stream { id } } }` reports `User.user` |
| Field Selection Merging | Compares streams below fields on two different object types; the text never does (gap 16) |
| Valid Operations | Follows the explanatory text, so it is the opposite of the formal text as written (gap 13) |
| Valid Root Field | Skips the rule when the schema has no root type for the operation |
| All five | Applies them to any directive named `defer` or `stream`, so a September 2026 schema with its own `@stream` gets them (gap 21) |
| Valid Operations, Labels | With two `@skip` directives or two `label` arguments, reads the first |

The last four were found by reading its source, not by the differential.

## Review

The finished work was read by two other models, GPT-6.2 Sol and Claude Opus 5.5, each on its own and against the proposal's text: both on `Incremental.tla`, one on validation and introspection, one on the kit. What that changed:

- **A fragment could be completed and lose its data.** A completion notice was only checked against the objects the client had when it came. A fragment whose data goes in an object that another fragment brings could be completed first and never deliver. It is now also checked against the data at the end (reading 4, the fixture `deferLate`).
- **A stream graphql-js sends was refused.** One `@defer` reached through two defer usages is announced twice with one label and path (gap 12). `pendingKnown` took that for a directive announced twice (reading 15, the fixture `deferRevisit`).
- **An incremental object result with no field passed,** also under a `@stream`'s id. It now needs a field, and a `@defer`'s notice.
- **Key order across the groups of one result** wasn't checked, nor that of a streamed item by any vector.
- **Introspection** asked for `@stream`'s arguments in the order the proposal writes them. graphql-js returns another, and §4.2's stable ordering is for a schema made from a document.
- **In validation,** the switched-off rules were only compared as whole documents; they are now compared rule by rule. The differential's classifiers for two documented discrepancies could explain a disagreement they shouldn't.
- **In the kit,** a case with an incremental stream for a fixture without the directives was graded by this proposal's clauses, none of which fails a run; an `update` after the stream had ended was dropped; a list index written as a string passed; and an id with a control character stopped the run.
- **In this document,** three gaps were added (10 to 12), three were toned down (19, 21 and 22, which the text half answers), reading 8 claimed more than the module does, and "a list of lists with `@stream`" was listed as not covered though the fixture `streamIf` covers it.

GPT-6.3 Astra then read the result once more, and the fixes, over five rounds. What that changed:

- **A fragment could still be completed before its data,** when another fragment that shares it sent it later: the check at the end only asked whether the client had the data by then, not whether it had it when the fragment was completed (reading 4, the fixture `deferLateShared`).
- **A fragment that failed early was refused.** Its completion with errors was checked against the objects the client had by then, so a group that failed in an object still to come, or one nulled later, didn't count as failed (reading 4).
- **In the kit,** replaying a run compared ids, so an adapter whose ids go on counting from one execution to the next couldn't be graded; a recorded case could place a result nowhere in its trace, or before the result it follows; two different ids could become one in TLA+; an `update` of a finished stream was dropped while a subscription was streamed; a stream that never stops sending results never stopped the run; one with hundreds of entries overflowed the checker's stack; and a record without an update's `response` was graded as a stream. Results that say nothing, empty lists of items among them, are now left out before the stream is checked, and one with over 100 entries left breaks `incrementalFormat`.
- **Two fragments could disagree on a failure they share,** when its object was nulled later: one reported it, and the other completed without errors (reading 2).

xAI's Grok 4.7 read it too, and the fixes, and found that an error without a usable path hid a `completedMatches` failure in the same case, and that the graphql-js adapter's `--fault` left the later results of a stream alone.

Not taken: Grok first wanted every fragment to report a failed group though its object was nulled. Reading 2 lets the failure go unreported then, and both reviewers agreed. And one reviewer read a completion notice's `errors` as the one error that failed the delivery and nothing else. Reading 3 keeps the wider reading, and says so.
