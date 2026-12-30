# graphql-tla

[GraphQL's specification](https://spec.graphql.org/September2026/) as executable TLA+, and a kit that checks any GraphQL implementation against it.

- **References** for §2–§7 of the spec (language, schema coordinates, type system, introspection, validation, coercion, execution, response format), written by hand from its algorithms and model checked with [tla-ts](https://github.com/aidenybai/tla-ts).
- **A conformance kit** ([`kit/`](kit)) that drives an implementation through a small adapter and checks its answers against the references.
- **[A conformance sheet](conformance/README.md)** recording what eleven implementations pass and break.
- **Models of behaviour over time:** mutations, subscriptions, `@defer` and `@stream`.
- **The fragment arguments proposal** ([graphql-spec#1081](https://github.com/graphql/graphql-spec/pull/1081)), stated beside the spec and graded informationally ([docs](docs/fragment-arguments.md)).
- **The incremental delivery proposal** ([graphql-spec#1110](https://github.com/graphql/graphql-spec/pull/1110)), `@defer` and `@stream`, stated and graded the same way ([docs](docs/incremental-delivery.md)).

Execution is where an executable reference earns its keep. One query has many correct responses: resolvers settle in any order, siblings may be cancelled, errors under an already-nulled position may be dropped. `Reference.tla` accepts exactly that set, so no golden file has to pick one.

The kit grades the [September 2026 edition](https://spec.graphql.org/September2026/) and labels anything that relies on a rule newer than October 2021 ("since September 2025", "new in September 2026"), so implementations of older editions can tell those failures apart.

## Can a subscription deliver a result after you cancel it?

Try it from a checkout with Node 22+. The [example](scripts/repro/subscription-cancel.mjs) pauses the second event's resolver, calls `return()` on the subscription, then lets the resolver finish.

```shell
npm ci
node scripts/repro/subscription-cancel.mjs
```

In graphql-js 17.1.0, the pending `next()` delivers event 2 **after the source is cancelled but before `return()` resolves**. The kit grades this as a SHOULD because the September 2026 spec leaves the fate of an event already executing unclear. [Run the same scenario through the kit](docs/graphql-js.md#replay-a-subscription-cancellation) or [see the recorded trace](conformance/graphql-js-17.md#execution-finding-1).

## Checking your implementation

The kit is on npm as `@0no-co/graphql-tla` (Node 22+):

```shell
npm install --save-dev @0no-co/graphql-tla
npx graphql-tla run execution --adapter "<command that starts your adapter>"
npx graphql-tla run validate --adapter "<command that starts your adapter>"
```

An adapter is a small program that speaks newline-delimited JSON: it builds the schema the kit sends and installs a resolver on every field that reports each call and returns what the kit says. [docs/conformance.md](docs/conformance.md) has the protocol, and [`kit/protocol.schema.json`](kit/protocol.schema.json) (exported as `@0no-co/graphql-tla/protocol.schema.json`) is its JSON Schema. The [graphql-js adapter](adapters/graphql-js) ships in the package as a worked example.

The kit has seven areas, each checking one part of the spec against its reference:

| Area | Spec | Reference | Vectors |
| --- | --- | --- | --- |
| [`execution`](docs/conformance.md) | §6, §7, §3 result coercion | `Reference.tla`, `Incremental.tla` | 51 fixtures, 19 of them for `@defer` and `@stream`, every outcome and schedule |
| [`parse`](docs/kit/parse.md) | §2, §3 grammar | `Lexer.tla`, `Parser.tla` | 2,847 sources |
| [`validate`](docs/kit/validate.md) | §5 | `Validation.tla` | 3,370 documents |
| [`coerce`](docs/kit/coerce.md) | §3.5, §3.9–§3.12, §6.1, §7.1 | `Coercion.tla` | 2,246 requests |
| [`schema`](docs/kit/schema.md) | §3 | `TypeSystem.tla` | 505 schemas |
| [`introspect`](docs/kit/introspect.md) | §4 | `Introspection.tla` | 71 queries over 21 schemas |
| [`coordinate`](docs/kit/coordinate.md) | §2.14 | `SchemaCoordinates.tla` | 210 coordinates |

Outside execution, every expected answer comes from evaluating the reference, never from graphql-js. Each run also checks the checker, with negative controls that must be caught. [docs/kit-areas.md](docs/kit-areas.md) describes how the areas work.

The references run on tla-ts by default. To use another checker that takes the same arguments and prints the same output, set `TLA_CHECKER` or pass `--checker "<command>"` (see [`kit/checker.mjs`](kit/checker.mjs)).

## Adapters

[`adapters/`](adapters) has adapters for graphql-js (16 and 17), graphql-java, Hot Chocolate, graphql-dotnet, graphql-core, graphql-ruby, graphql-go, Juniper, async-graphql and Apollo Kotlin. Each adapter's README says how it maps the protocol onto its implementation; the [conformance sheet](conformance/README.md) has what each one passes and breaks, with the shortest failing case for each finding. `npm run conformance` regenerates it, and the [`website/`](website/README.md) browses it.

## How it fits together

```
fixtures/*.graphql ──generate──▶ specs/lib/fixtures.ts ──▶ specs/execution.ts ──tla-ts──▶ Execution.tla
                           └───▶ specs/Fixtures.tla ──┐                                      │
                                                     ▼                                       ▼
                       specs/Reference.tla ◀── specs/GraphQLResponse.tla ◀── refines ── ExecutionConformance.tla
                              ▲
                              └── every response from an implementation, through kit/ and an adapter
```

| Part | Files | What it is |
| --- | --- | --- |
| Execution reference | [`Reference.tla`](specs/Reference.tla) | Which responses the spec allows, given what each resolver did. |
| Incremental delivery | [`Incremental.tla`](specs/Incremental.tla) | Which incremental streams the `@defer` and `@stream` proposal allows. |
| Contract | [`GraphQLResponse.tla`](specs/GraphQLResponse.tla) | What an observer sees: one response, valid, final and eventually sent. |
| Executor | [`execution.ts`](specs/execution.ts) | A step-by-step executor where each resolver settles in any order, to any outcome. |
| Refinement | [`ExecutionConformance.tla`](specs/ExecutionConformance.tla) | The executor refines the contract on every fixture, variant and schedule. |
| Language | [`Lexer.tla`](specs/Lexer.tla), [`Parser.tla`](specs/Parser.tla) | §2, and §3's type system language. |
| Schema coordinates | [`SchemaCoordinates.tla`](specs/SchemaCoordinates.tla) | §2.14 |
| Type system | [`TypeSystem.tla`](specs/TypeSystem.tla) | §3, with type system extensions. |
| Introspection | [`Introspection.tla`](specs/Introspection.tla) | §4 |
| Validation | [`Validation.tla`](specs/Validation.tla) | §5, each rule returning its violations. |
| Coercion | [`Coercion.tla`](specs/Coercion.tla) | Input coercion, variables, arguments, source streams and request errors. |
| Scenarios | [`mutation.ts`](specs/mutation.ts), [`subscription.ts`](specs/subscription.ts), [`defer.ts`](specs/defer.ts), [`stream.ts`](specs/stream.ts) | Models of behaviour over time. |

Every property must be broken by at least one planted bug (a mutant), and every reference is checked differentially against graphql-js. [docs/references.md](docs/references.md) lists the fixtures, properties, differentials and mutants.

## Development

```shell
npm install
npm run check                # everything below
npm run check:specs          # specs, modules, mutants and coverage
npm run check:specs defer    # only names containing "defer"
npm run check:graphql-js     # the conformance kit on graphql-js 16 and 17
npm run check:differentials  # the references against graphql-js
npm run check:mutants        # each differential must catch every bug planted in its reference
npm run fixtures             # regenerate fixture data after editing fixtures/
```

With `TLA_CACHE=<directory>` in the environment, each finished model check's result is kept there, and a check whose modules, config, arguments and tla-ts version are all unchanged takes its result from it. CI does this too. To run everything again there, start the `check` workflow by hand with `fresh`.

[docs/writing-specs.md](docs/writing-specs.md) covers the layout, the mutant format and tla-ts pitfalls.

## Limits

- Model checking explores small fixtures exhaustively (lists of at most two items). It proves nothing about all schemas.
- The references were checked differentially against graphql-js only, so a bug they share with graphql-js passes everywhere.
- The scenario specs each model one fixed operation.

## Further reading

- [docs/spec-comparison.md](docs/spec-comparison.md): the references next to the spec, chapter by chapter, and the readings taken where it is ambiguous.
- [docs/spec-gaps.md](docs/spec-gaps.md): where the spec text is ambiguous, contradicts itself or leaves a rule out.
- [docs/graphql-js.md](docs/graphql-js.md): what graphql-js 16 and 17 do, in and outside the kit.

## License

MIT. See [LICENSE](LICENSE).
