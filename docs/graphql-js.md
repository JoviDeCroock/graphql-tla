# What graphql-js does

graphql-js 16.15.0 and 17.1.0 are the references' oracle (see [references.md](references.md)). The kit's findings for each, by area and check, are in their conformance sheets: [16](../conformance/graphql-js-16.md), [17](../conformance/graphql-js-17.md). In short:

- **Execution:** both deliver the result of an event that was executing when the client cancelled (`nothingAfterCancel`, SHOULD, §6.2.3.2). Every other check passes.
- **Parse:** both reject `"\u{000000041}"`; 16 rejects September 2026's new syntax (empty selection sets, directives on directive definitions, `extend directive`).
- **Validate:** both accept a `__typename` merge conflict, `1e400` as a Float literal, and a nullable variable for a wrapped OneOf input field; 16 lacks Operation Type Existence and the subscription-root `@skip`/`@include` rule.
- **Coerce:** both execute an operation in a document with type system definitions and pass `1e400` as `Infinity`; 16 drops unknown input object fields.
- **Schema:** both accept a type named like a built-in, self-referencing directives, uncoercible defaults and `extend input In @oneOf`; 16 misses several more rules, and 17 three directive extension rules.
- **Introspect:** 16's `@deprecated(reason:)` and `includeDeprecated` aren't Non-Null (SHOULD); 17 adds `FRAGMENT_VARIABLE_DEFINITION` (informational).
- **Coordinate:** both pass every check.
- **Fragment arguments** (17 with `experimentalFragmentArguments`, informational): agrees on every parse and coerce vector, and on 587 of 605 validate vectors ([fragment-arguments.md](fragment-arguments.md)).

## Replay a subscription cancellation

The [standalone example](../scripts/repro/subscription-cancel.mjs) calls graphql-js directly. To compare it with the kit, run this from a checkout after `npm ci`:

```shell
node kit/cli.mjs run execution --adapter "node adapters/graphql-js/adapter.mjs --graphql 17" --fixtures subscription --no-exhaustive --random 0
```

The [stream scenarios](conformance.md#subscription-streams) still run with zero random runs. Look for `cancelled while an event executes`. The client has already asked for the second result when it cancels. The source stops, the pending request receives its result, then the response stream completes. No third event is needed.

The kit runs that scenario twice on this fixture, so the warning covers two cases. The [full report](../conformance/graphql-js-17.md#execution-finding-1) includes two more from `subscriptionAlias`. The command exits successfully unless you add `--strict`, which also fails on SHOULD findings.

[§6.2.3.2](https://spec.graphql.org/September2026/#sec-Subscription.Response-Stream) calls for cancelling the source and completing the response stream. It leaves open what to do with work already in progress, hence the kit's SHOULD grade for `nothingAfterCancel`. When comparing adapters, check where each one [pauses the event](conformance.md#subscription-streams). Some can only pause the request for the next event, before execution starts.

## Outside the kit's fixtures

Reading and running graphql-js while writing the specs turned up:

- **Errors under nulled positions:** since 16.13.0, and in 17, graphql-js drops errors raised under a position error propagation already nulled (`_hasNulledPosition`, graphql-js#4458). This implements graphql-spec#1184, still open.
- **Mutations:** both stop running root fields once a Non-Null root field fails (`promiseReduce`). The spec allows but doesn't require it.
- **Subscriptions:** 17's `mapAsyncIterable` never overlaps event executions, but still delivers an in-flight event after `return()`; §6.2.3.2 doesn't say what becomes of it, so the kit grades this as a SHOULD (`nothingAfterCancel`). 16's `mapAsyncIterator` overlaps executions when `next()` is called concurrently, so responses can settle out of order.
- **Async iterable lists** ([graphql-js#5003](https://github.com/graphql/graphql-js/issues/5003)): in 17.1.0, if a list's parent is nulled while the first `next()` is pending, `return()` waits for that `next()`, so it's never called if `next()` hangs. This affects plain lists and `@stream`'s initial items; `info.getAbortSignal()` does fire. Repro: [`scripts/repro/stream-return.mjs`](../scripts/repro/stream-return.mjs).
- **`@defer` with a null `data`:** with nothing pending, 17.1.0 sends a plain `{ data, errors }` result instead of an incremental one.
- **`@defer` failures:** a failed deferred fragment reports only the error that reached its boundary, discarding errors already collected inside it.
- **Abandoned siblings:** sibling resolvers under a nulled position aren't cancelled; their results are discarded.
