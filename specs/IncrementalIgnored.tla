---- MODULE IncrementalIgnored ----
(***************************************************************************)
(* A service may act on no @defer and no @stream (graphql-spec#1110:       *)
(* "GraphQL clients must be able to process a response that ignores        *)
(* individual @defer and/or @stream directives"), and its response is then *)
(* one execution result, which the kit grades with Reference.tla. So with  *)
(* nothing acted on, Incremental.tla's result has to be Reference.tla's:   *)
(* it has field collection, an execution plan and completion of its own,   *)
(* and this module checks that they change nothing, on every fixture and   *)
(* for everything its resolvers may have produced so far.                  *)
(*                                                                         *)
(*   fixture   one of Fixtures.tla's, with or without the directives       *)
(*   outcomes  what each settled resolver produced; grows one resolver at  *)
(*             a time, in any order, to any outcome its type allows        *)
(*                                                                         *)
(* The resolvers that may settle are found with Reference.tla's operators  *)
(* alone: the root fields, and the fields and items of whatever has        *)
(* settled to an object or a list, whether or not an error has nulled it.  *)
(* That is every oracle an executor can show the kit, and more: specs/     *)
(* execution.ts runs a mutation's root fields serially, and doesn't run    *)
(* the fixtures that use the directives, which to it are ordinary queries. *)
(***************************************************************************)
EXTENDS Incremental, Fixtures

VARIABLES fixture, outcomes
vars == <<fixture, outcomes>>

Fx == Fixtures[fixture]

\* The positions whose resolver has been called and hasn't settled, at and
\* below the position at `path`: itself, or what its outcome started.
RECURSIVE Frontier(_, _, _, _, _)
Frontier(fx, O, path, type, fields) ==
  IF path \notin DOMAIN O THEN {[path |-> path, type |-> type]}
  ELSE
    LET outcome == O[path]
        inner == Nullable(type)
    IN CASE outcome.kind = "list" /\ IsList(inner) ->
              UNION {Frontier(fx, O, Append(path, ToString(i - 1)), OfType(inner), fields) : i \in 1..outcome.length}
         [] outcome.kind \notin {"null", "error"} /\ Expected(fx, inner) = "object"
              /\ ObjectTypeOf(fx, inner, outcome) # NoObjectType ->
              LET objectType == ObjectTypeOf(fx, inner, outcome)
                  collected == CollectSubfields(fx, objectType, fields)
                  grouped == Executed(fx, objectType, collected.grouped)
              IN IF collected.failed THEN {}
                 ELSE UNION {IF IsTypename(grouped[j]) THEN {}
                             ELSE Frontier(fx, O, Append(path, grouped[j].key),
                                           FieldType(fx, objectType, grouped[j].fields[1].field.name),
                                           grouped[j].fields)
                             : j \in DOMAIN grouped}
         [] OTHER -> {}

Waiting ==
  LET grouped == RootGroups(Fx) IN
  UNION {IF IsTypename(grouped[j]) THEN {}
         ELSE Frontier(Fx, outcomes, <<grouped[j].key>>,
                       FieldType(Fx, RootType(Fx), grouped[j].fields[1].field.name), grouped[j].fields)
         : j \in DOMAIN grouped}

\* What a resolver at a position of this type may produce: null, an error,
\* a leaf, a list of up to maxListLength items, or an object of a possible
\* type; and in a fixture with invalid results, a value of the wrong shape.
Outcome(kind, type, length) == [kind |-> kind, type |-> type, length |-> length]
Choices(fx, type) ==
  LET inner == Nullable(type)
      expected == Expected(fx, inner)
  IN {Outcome("null", "", 0), Outcome("error", "", 0)}
       \cup (CASE expected = "list" ->
                    {Outcome("list", "", n) : n \in 0..fx.maxListLength}
                      \cup (IF fx.invalidResults THEN {Outcome("leaf", "", 0)} ELSE {})
               [] expected = "leaf" ->
                    {Outcome("leaf", "", 0)} \cup (IF fx.invalidResults THEN {Outcome("object", "", 0)} ELSE {})
               [] OTHER -> {Outcome("object", t, 0) : t \in TypeDef(fx, inner.name).possibleTypes})

Init ==
  /\ fixture \in DOMAIN Fixtures
  /\ outcomes = <<>>

Settle ==
  \E position \in Waiting : \E outcome \in Choices(Fx, position.type) :
    /\ outcomes' = (position.path :> outcome) @@ outcomes
    /\ UNCHANGED fixture

\* Once every resolver has settled, nothing more happens.
Next == Settle \/ (Waiting = {} /\ UNCHANGED vars)

\* With no @defer and no @stream acted on, the proposal's initial result is
\* September 2026's result: the same kind (pending, a value, nulled), the
\* same data, the same raised errors, causes and nulls.
IgnoringDeferAndStreamIsExecuteQuery ==
  InitialResult(Ctx(Fx, outcomes, NoPlan)) = ExecuteQuery(Fx, outcomes)
====
