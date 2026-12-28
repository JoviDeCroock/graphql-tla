---- MODULE Incremental ----
(***************************************************************************)
(* Incremental delivery, @defer and @stream, written by hand from the      *)
(* proposal graphql-spec#1110. No release has it, September 2026 included. *)
(* The text read here:                                                     *)
(*                                                                         *)
(*   §3 (the directives), §5 and §7 (the response format): the branch      *)
(*     incremental-integration at 506e6b2101cc, where those sections are   *)
(*     reviewed and merged                                                 *)
(*   §6 (execution): the full proposal at 045e19363c2b, which the          *)
(*     integration branch doesn't have yet                                 *)
(*                                                                         *)
(* It extends Reference.tla and changes none of it: with no @defer and no  *)
(* @stream acted on, InitialResult below is Reference!ExecuteQuery         *)
(* (specs/IncrementalIgnored.tla checks that on every fixture).            *)
(*                                                                         *)
(* The proposal lets a service ignore any @defer or @stream ("GraphQL      *)
(* clients must be able to process a response that ignores individual      *)
(* @defer and/or @stream directives"), and it doesn't say when results are *)
(* sent: CreateWorkQueue, which YieldIncrementalResults calls, isn't       *)
(* defined, and its execution section has no @stream yet. So this module   *)
(* doesn't compute one stream. It says whether a stream an observer saw is *)
(* one the proposal allows:                                                *)
(*                                                                         *)
(*   1. What the service acted on is read off the stream (PlanOf): the     *)
(*      @defer and @stream it sent a pending notice for, and how many      *)
(*      items of a streamed list came with the list.                       *)
(*   2. Given that plan, §6 fixes what each piece of data is: the initial  *)
(*      result, each execution group of a deferred fragment, each streamed *)
(*      item (InitialResult, GroupResult, ItemResult).                     *)
(*   3. StreamClauses checks every payload against those, with the         *)
(*      resolvers that had settled when it was sent, and the bookkeeping   *)
(*      §7 asks for: ids, pending and completion notices, hasNext.         *)
(*                                                                         *)
(* Data shapes, beside Reference.tla's:                                    *)
(*   selection      has defer [present, if, label] and stream [present,    *)
(*                  if, label, initialCount]; label is "" without one      *)
(*   deferred       [label, path]: a deferred fragment, the @defer with    *)
(*                  this label at the object position `path`               *)
(*   usage          the proposal's defer usage: a sequence of deferred     *)
(*                  fragments, outermost first; <<>> is "not deferred"     *)
(*   detail         [field, fragmentVariables, usage]                      *)
(*   plan           [deferred, streamed]: a set of deferred fragments and  *)
(*                  a set of [label, path, initial]                        *)
(*   payload        [hasData, data, errors, pending, incremental,          *)
(*                  completed, hasNext, after]; `after` is how many        *)
(*                  resolvers had settled when it was sent                 *)
(*   pending        [id, path, label]                                      *)
(*   incremental    [id, subPath, items, data, errors]: `items` says it is *)
(*                  an incremental list result, and data is then a list    *)
(*   completed      [id, failed, errors]: `failed` says it has errors      *)
(*                                                                         *)
(* Not here: @defer and @stream in a mutation or a subscription, an        *)
(* initialCount below 0, a source of items that fails or never ends, and   *)
(* a client that cancels. The fixtures have none of these.                 *)
(*                                                                         *)
(* A payload's framing is taken as read: that an update has no data or     *)
(* errors of its own, that the initial result has pending notices, and     *)
(* the entries and types §7 gives each map. A payload here has a place for *)
(* no more than that, and whoever builds one checks it first: the kit does *)
(* (incrementalFormat in kit/execution/check.mjs).                         *)
(***************************************************************************)
EXTENDS Reference

-----------------------------------------------------------------------------
(* What the service acted on *)

NoPlan == [deferred |-> {}, streamed |-> {}, all |-> FALSE]

\* The fixture, the resolvers settled so far, and the plan.
Ctx(fx, O, plan) == [fx |-> fx, O |-> O, plan |-> plan]

\* Whether the `if` of a @defer or @stream turns it off. CollectFields:
\* "If selection provides the directive @defer and its if argument is not
\* false and is not a variable in variableValues with the value false". So
\* a variable with no value, or with null, leaves it on. A fragment's
\* variable is read before the operation's (the fragment arguments
\* proposal, graphql-spec#1081; the two proposals don't mention each other).
IfIsFalse(fx, condition, fragmentVariables) ==
  CASE condition.kind = "absent" -> FALSE
    [] condition.kind = "literal" -> ~condition.value
    [] OTHER ->
         LET scoped == ScopedValues(fx, condition.variable, fragmentVariables)
         IN condition.variable \in DOMAIN scoped /\ scoped[condition.variable] = "false"

\* A deferred fragment: the proposal's "{deferDirective}: the defer
\* directive node" at the path "at which the fields they defer are spread"
\* (GetNewDeferMap). A label is unique in a document, so it stands for the
\* node. A @defer without a label has "" for one, which stands for its node
\* only while a fixture has one such @defer (scripts/generate-fixtures.mjs
\* refuses a second): two of them at one position would be one here.
\*
\* One directive at one position may be reached through several defer
\* usages (a fragment spread deferred and then plainly, with a @defer
\* inside it): by the algorithm those are several deferred fragments, each
\* announced, with one label and one path. Here they are one Deferred, and
\* UsagesOf says how many notices it may have.
Deferred(label, path) == [label |-> label, path |-> path]

\* "A defer usage represents the usage of a @defer directive during field
\* collection": its deferDirective and its parentDeferUsage. Here a usage is
\* the whole chain, outermost first.
NoUsage == <<>>
IsAncestor(a, b) == Len(a) < Len(b) /\ SubSeq(b, 1, Len(a)) = a
FragmentOf(usage) == usage[Len(usage)]

\* Whether the service defers the fragment `selection` spreads at the
\* object position `path`: the directive is on, and the service acted on it.
DefersAt(x, selection, fragmentVariables, path) ==
  /\ selection.defer.present
  /\ ~IfIsFalse(x.fx, selection.defer.if, fragmentVariables)
  /\ (x.plan.all \/ Deferred(selection.defer.label, path) \in x.plan.deferred)

-----------------------------------------------------------------------------
(* §6.3.2 Field Collection, with defer usages *)

\* "A field detail is used to correlate a field in a selection set with the
\* necessary information to describe how this field is used in a deferred
\* fragment": the field and "the defer usage enclosing the selection, if
\* any". The fragment variables are the other proposal's.
Detail(field, fragmentVariables, usage) ==
  [field |-> field, fragmentVariables |-> fragmentVariables, usage |-> usage]

\* "A visited fragment state is ... an unordered map of fragment names to a
\* set of defer directive nodes. A null value in the value set represents a
\* fragment that has already been visited in a non-deferred context." Here
\* it is a set of visits: [name, deferred, label], with deferred FALSE for
\* that null.
Visit(name, deferred, label) == [name |-> name, deferred |-> deferred, label |-> label]

\* CollectFields(objectType, selectionSet, variableValues, deferUsage,
\* visitedFragments) for the object position `path`, over selections[i..],
\* threading [grouped, visited, failed] as Reference!CollectFrom does. A
\* fragment spread:
\*
\*   "If null is in visitedDeferSet, continue with the next selection"
\*   with @defer on: "If deferDirective is in visitedDeferSet, continue",
\*     otherwise a new defer usage whose parent is the one it is in
\*   "Otherwise, if deferUsage is defined": visited under that usage's
\*     directive, and collected with it
\*   "Otherwise: ... Add null to visitedDeferSet."
\*
\* A @defer the service didn't act on is no @defer: "the data can be found
\* either in the data entry in the initial incremental stream result, or
\* one of the prior incremental stream update result".
RECURSIVE CollectIn(_, _, _, _, _, _, _, _)
CollectIn(x, path, objectType, selections, fragmentVariables, usage, i, acc) ==
  IF i > Len(selections) \/ acc.failed THEN acc
  ELSE
    LET fx == x.fx
        selection == selections[i]
        next ==
          IF ~IsIncluded(fx, selection, fragmentVariables) THEN acc
          ELSE CASE selection.kind = "field" ->
                      [acc EXCEPT !.grouped =
                         AppendField(@, ResponseKey(selection), Detail(selection, fragmentVariables, usage))]
                 [] selection.kind = "fragmentSpread" ->
                      IF selection.name \notin DOMAIN fx.fragments THEN acc
                      ELSE
                        LET fragment == fx.fragments[selection.name]
                            defers == DefersAt(x, selection, fragmentVariables, path)
                            visit ==
                              IF defers THEN Visit(selection.name, TRUE, selection.defer.label)
                              ELSE IF usage # NoUsage THEN Visit(selection.name, TRUE, FragmentOf(usage).label)
                              ELSE Visit(selection.name, FALSE, "")
                            inner == IF defers THEN Append(usage, Deferred(selection.defer.label, path)) ELSE usage
                        IN IF ~DoesFragmentTypeApply(fx, objectType, fragment.typeCondition) THEN acc
                           ELSE IF Visit(selection.name, FALSE, "") \in acc.visited \/ visit \in acc.visited THEN acc
                           ELSE
                             LET visited == [acc EXCEPT !.visited = @ \cup {visit}]
                                 coerced == CoerceSpreadArguments(fx, fragment, selection, fragmentVariables)
                                 defined == {fragment.variableDefinitions[d].name
                                             : d \in DOMAIN fragment.variableDefinitions}
                             IN IF ~coerced.ok THEN [visited EXCEPT !.failed = TRUE]
                                ELSE CollectIn(x, path, objectType, fragment.selectionSet,
                                               FragmentVariables(defined, coerced.values), inner, 1, visited)
                 [] OTHER ->
                      IF /\ selection.typeCondition # ""
                         /\ ~DoesFragmentTypeApply(fx, objectType, selection.typeCondition)
                      THEN acc
                      ELSE
                        LET inner == IF DefersAt(x, selection, fragmentVariables, path)
                                     THEN Append(usage, Deferred(selection.defer.label, path))
                                     ELSE usage
                        IN CollectIn(x, path, objectType, selection.selectionSet, fragmentVariables, inner, 1, acc)
    IN CollectIn(x, path, objectType, selections, fragmentVariables, usage, i + 1, next)

\* CollectSubfields(objectType, fields, variableValues): "Let field and
\* deferUsage be the corresponding entries on fieldDetails ...
\* CollectFields(objectType, fieldSelectionSet, variableValues, deferUsage)",
\* each with a visited fragment state of its own.
RECURSIVE SubfieldsFrom(_, _, _, _, _, _)
SubfieldsFrom(x, path, objectType, details, i, collected) ==
  IF i > Len(details) \/ collected.failed THEN collected
  ELSE SubfieldsFrom(x, path, objectType, details, i + 1,
         Collected(CollectIn(x, path, objectType, details[i].field.selectionSet,
                             details[i].fragmentVariables, details[i].usage, 1,
                             [grouped |-> collected.grouped, visited |-> {}, failed |-> FALSE])))

SubfieldsIn(x, path, objectType, details) ==
  SubfieldsFrom(x, path, objectType, details, 1, [grouped |-> <<>>, failed |-> FALSE])

RootCollectedIn(x) ==
  Collected(CollectIn(x, <<>>, RootType(x.fx), x.fx.operation, NoFragmentVariables, NoUsage, 1,
                      [grouped |-> <<>>, visited |-> {}, failed |-> FALSE]))

RootGroupedIn(x) ==
  IF RootCollectedIn(x).failed THEN <<>>
  ELSE Executed(x.fx, RootType(x.fx), RootCollectedIn(x).grouped)

-----------------------------------------------------------------------------
(* §6 Execution Plan Generation *)

\* GetFilteredDeferUsageSet(fieldDetailsList): "If deferUsage is not
\* defined: Remove all entries from filteredDeferUsageSet. Return", and
\* otherwise the usages none of whose ancestors is in the set ("If
\* parentDeferUsage is contained by filteredDeferUsageSet: Remove
\* deferUsage").
FilteredUsages(details) ==
  LET all == {details[i].usage : i \in DOMAIN details} IN
  IF NoUsage \in all THEN {}
  ELSE {u \in all : ~\E v \in all : IsAncestor(v, u)}

\* BuildExecutionPlan(originalCollectedFieldsMap, parentDeferUsages): "If
\* filteredDeferUsageSet is the equivalent set to parentDeferUsages", the
\* entry stays in the collected fields map that is executed now. Mine is
\* that map for the unit `unit`: a set of usages, {} for what isn't
\* deferred.
Mine(grouped, unit) == SelectSeq(grouped, LAMBDA g : FilteredUsages(g.fields) = unit)

\* The deferred fragments a unit incrementally completes
\* (CollectExecutionGroups: "For each deferUsage in deferUsageSet: Let
\* deferredFragment be the entry for deferUsage in deferMap").
FragmentsOf(unit) == {FragmentOf(u) : u \in unit}

-----------------------------------------------------------------------------
(* @stream *)

\* The plan's entries for the list a field resolved to at `path`: the
\* field's @stream is on, and the service acted on it. ExecuteField reads
\* the first field of the set, and "Field Selection Merging" lets a field
\* with @stream share its response name with no other
\* (HasNoOverlappingStreams), so it is the only one.
StreamsAt(x, path, details) ==
  LET stream == details[1].field.stream IN
  IF ~stream.present \/ IfIsFalse(x.fx, stream.if, details[1].fragmentVariables) THEN {}
  ELSE {s \in x.plan.streamed : s.label = stream.label /\ s.path = path}

Least(a, b) == IF a < b THEN a ELSE b
Most(a, b) == IF a > b THEN a ELSE b

\* How many of a list's `length` items complete with the list. All of them,
\* unless the service streams it: then the `initial` the stream shows.
\* `outer` says the list is a field's value: "If the field type incorporates
\* multiple List type modifiers, only the outermost list is streamed."
InitialItems(x, path, details, outer, length) ==
  IF ~outer \/ StreamsAt(x, path, details) = {} THEN length
  ELSE Least(length, (CHOOSE s \in StreamsAt(x, path, details) : TRUE).initial)

-----------------------------------------------------------------------------
(* §6.4 Executing Fields, one unit at a time *)

\* Reference!CompletePosition, CompleteNullable and CompleteFields for one
\* unit of the execution plan: an object completes only the fields of the
\* unit (ExecuteCollectedFields runs on the unit's own collected fields
\* map), and a streamed list only its initial items. Everything else
\* belongs to another unit. A Result is what it is in Reference.tla, and
\* an error stops where the unit's data stops.
RECURSIVE UnitPosition(_, _, _, _, _, _), UnitNullable(_, _, _, _, _, _), UnitFields(_, _, _, _, _)

UnitFields(x, unit, path, objectType, grouped) ==
  [i \in DOMAIN grouped |->
     IF IsTypename(grouped[i])
     THEN Result("value", [LeafJson EXCEPT !.value = objectType], {}, {}, {})
     ELSE UnitPosition(x, unit, Append(path, grouped[i].key),
                       FieldType(x.fx, objectType, grouped[i].fields[1].field.name),
                       grouped[i].fields, TRUE)]

UnitPosition(x, unit, path, type, details, outer) ==
  CompleteWith(x.fx, path, type, UnitNullable(x, unit, path, Nullable(type), details, outer))

UnitNullable(x, unit, path, type, details, outer) ==
  IF path \notin DOMAIN x.O THEN Pending
  ELSE
    LET fx == x.fx
        outcome == x.O[path]
    IN
    CASE outcome.kind = "error" -> Result("error", NullJson, {path}, {path}, {})
      [] outcome.kind = "null" -> Result("null", NullJson, {}, {}, {})
      [] Expected(fx, type) # "object" /\ outcome.kind # Expected(fx, type) ->
           Result("error", NullJson, {path}, {path}, {})
      [] Expected(fx, type) = "leaf" -> Result("value", LeafJson, {}, {}, {})
      [] Expected(fx, type) = "list" ->
           LET count == InitialItems(x, path, details, outer, outcome.length)
               items == [i \in 1..count |->
                          UnitPosition(x, unit, Append(path, ToString(i - 1)),
                                       OfType(type), details, FALSE)]
           IN Combine(path, items,
                      [kind |-> "list", value |-> "", entries |-> <<>>,
                       items |-> [i \in DOMAIN items |-> items[i].json]])
      [] ObjectTypeOf(fx, type, outcome) = NoObjectType ->
           Result("error", NullJson, {path}, {path}, {})
      [] OTHER ->
           LET objectType == ObjectTypeOf(fx, type, outcome)
               collected == SubfieldsIn(x, path, objectType, details)
               grouped == Mine(Executed(fx, objectType, collected.grouped), unit)
               children == UnitFields(x, unit, path, objectType, grouped)
           IN IF collected.failed
              THEN Result("error", NullJson, {path}, {path}, {})
              ELSE Combine(path, children, ObjectJson(grouped, children))

\* ExecuteRootSelectionSet: "Let data and work be the result of
\* ExecuteExecutionPlan", for the collected fields map that isn't deferred.
\* The root is handled as Reference!ExecuteQuery handles it.
InitialResult(x) ==
  LET grouped == Mine(RootGroupedIn(x), {})
      fields == UnitFields(x, {}, <<>>, RootType(x.fx), grouped)
      data == Combine(<<>>, fields, ObjectJson(grouped, fields))
  IN IF RootCollectedIn(x).failed
     THEN Result("nulled", NullJson, {<<>>}, {<<>>}, {[path |-> <<>>, cause |-> {<<>>}]})
     ELSE IF data.kind = "error"
     THEN Result("nulled", NullJson, data.raised, data.cause,
                 {[path |-> <<>>, cause |-> data.cause]})
     ELSE data

-----------------------------------------------------------------------------
(* Response positions *)

NoType == [name |-> "", wrappers |-> <<>>]
NoPosition == [exists |-> FALSE, type |-> NoType, details |-> <<>>, item |-> FALSE]

\* The position at `path`, given what has settled: [exists, type, details,
\* item], its declared type, the field details that select it, and whether
\* it is an item of a list and not a field's own value. The root exists
\* and no field selects it. ObjectTypeAt is the object type whose fields
\* are collected at an object position (NoObjectType anywhere else), and
\* GroupedAt its collected fields map, every unit's entries together.
RECURSIVE PositionAt(_, _), ObjectTypeAt(_, _), GroupedAt(_, _)

ObjectTypeAt(x, path) ==
  IF path = <<>> THEN RootType(x.fx)
  ELSE
    LET position == PositionAt(x, path) IN
    IF ~position.exists \/ path \notin DOMAIN x.O THEN NoObjectType
    ELSE
      LET type == Nullable(position.type)
          outcome == x.O[path]
      IN IF outcome.kind \in {"null", "error"} \/ Expected(x.fx, type) # "object" THEN NoObjectType
         ELSE ObjectTypeOf(x.fx, type, outcome)

GroupedAt(x, path) ==
  IF path = <<>> THEN RootGroupedIn(x)
  ELSE
    LET objectType == ObjectTypeAt(x, path) IN
    IF objectType = NoObjectType THEN <<>>
    ELSE
      LET collected == SubfieldsIn(x, path, objectType, PositionAt(x, path).details)
      IN IF collected.failed THEN <<>> ELSE Executed(x.fx, objectType, collected.grouped)

PositionAt(x, path) ==
  IF path = <<>> THEN [exists |-> TRUE, type |-> NoType, details |-> <<>>, item |-> FALSE]
  ELSE
    LET parent == SubSeq(path, 1, Len(path) - 1)
        key == path[Len(path)]
        grouped == GroupedAt(x, parent)
        above == PositionAt(x, parent)
        isItem ==
          /\ above.exists /\ parent # <<>> /\ parent \in DOMAIN x.O
          /\ x.O[parent].kind = "list"
          /\ IsList(Nullable(above.type))
          /\ key \in {ToString(i - 1) : i \in 1..x.O[parent].length}
    IN IF \E i \in DOMAIN grouped : grouped[i].key = key /\ ~IsTypename(grouped[i])
       THEN LET group == grouped[CHOOSE i \in DOMAIN grouped : grouped[i].key = key]
            IN [exists |-> TRUE,
                type |-> FieldType(x.fx, ObjectTypeAt(x, parent), group.fields[1].field.name),
                details |-> group.fields, item |-> FALSE]
       ELSE IF isItem
       THEN [exists |-> TRUE, type |-> OfType(Nullable(above.type)), details |-> above.details, item |-> TRUE]
       ELSE NoPosition

\* The unit that executes the fields of the object at `path`: the unit its
\* own field is in. A list item is in its list's unit.
UnitOf(x, path) == FilteredUsages(PositionAt(x, path).details)

\* The execution groups at an object position (CollectExecutionGroups: one
\* "For each deferUsageSet and collectedFieldsMap in
\* newCollectedFieldsMaps"), each named by its set of usages.
GroupsAt(x, path) ==
  LET grouped == GroupedAt(x, path) IN
  {FilteredUsages(grouped[i].fields) : i \in DOMAIN grouped} \ {UnitOf(x, path)}

GroupKeys(x, path, unit) ==
  LET grouped == Mine(GroupedAt(x, path), unit) IN {grouped[i].key : i \in DOMAIN grouped}

\* ExecuteExecutionGroup(collectedFieldsMap, objectType, objectValue, ...):
\* the group's fields, executed with its own deferUsageSet. kind "value"
\* has its data, an object; "error" says an execution error left that data,
\* so the group failed (§7: "the incremental object result is considered
\* failed and should not be included in the incremental stream").
GroupResult(x, path, unit) ==
  LET grouped == Mine(GroupedAt(x, path), unit)
      fields == UnitFields(x, unit, path, ObjectTypeAt(x, path), grouped)
  IN Combine(path, fields, ObjectJson(grouped, fields))

\* Item `index` (from 0) of the streamed list at `path`, completed as an
\* item of the list's type, in the list's unit. kind "error" says an
\* execution error left the item, which is Non-Null, so the stream failed
\* (§7: errors that "propagate to the response position of the incremental
\* list result (i.e. the streamed list)").
ItemResult(x, path, index) ==
  LET position == PositionAt(x, path) IN
  UnitPosition(x, FilteredUsages(position.details), Append(path, ToString(index)),
               OfType(Nullable(position.type)), position.details, FALSE)

\* Whether a @defer labelled `label` was collected at the object position
\* `path`, and whether the list at `path` is one a @stream labelled `label`
\* streams: a field's own value, not a list inside it ("only the outermost
\* list is streamed"). A notice for anything else names no directive at
\* that position.
DefersKnownAt(x, label, path) ==
  LET grouped == GroupedAt(x, path) IN
  \E i \in DOMAIN grouped : \E d \in DOMAIN grouped[i].fields :
    LET usage == grouped[i].fields[d].usage IN
    \E u \in DOMAIN usage : usage[u] = Deferred(label, path)

\* How many defer usages the @defer labelled `label` at the object position
\* `path` has when every @defer that is on is acted on: the chains of
\* usages that end in it. A service that acts on all of them has that many
\* deferred fragments to announce there. (A fragment it defers and doesn't
\* announce, for having nothing of its own, still makes a usage of the
\* @defers inside it: so every @defer counts here, not only the plan's.)
UsagesOf(x, label, path) ==
  LET grouped == GroupedAt([x EXCEPT !.plan.all = TRUE], path)
      usages == UNION {{grouped[i].fields[d].usage : d \in DOMAIN grouped[i].fields} : i \in DOMAIN grouped}
  IN Cardinality(UNION {{SubSeq(usage, 1, u) : u \in {v \in DOMAIN usage : usage[v] = Deferred(label, path)}}
                        : usage \in usages})

StreamKnownAt(x, label, path) ==
  LET position == PositionAt(x, path) IN
  /\ path # <<>> /\ position.exists /\ position.details # <<>> /\ ~position.item
  /\ path \in DOMAIN x.O /\ x.O[path].kind = "list" /\ IsList(Nullable(position.type))
  /\ \E s \in StreamsAt(x, path, position.details) : s.label = label

-----------------------------------------------------------------------------
(* §7 The client's data *)

AbsentJson == [kind |-> "absent", value |-> "", entries |-> <<>>, items |-> <<>>]

\* The value at a response path of the data, or AbsentJson.
RECURSIVE JsonAt(_, _)
JsonAt(json, path) ==
  IF path = <<>> THEN json
  ELSE
    CASE json.kind = "object" /\ (\E i \in DOMAIN json.entries : json.entries[i].key = path[1]) ->
           JsonAt(json.entries[CHOOSE i \in DOMAIN json.entries : json.entries[i].key = path[1]].value,
                  Tail(path))
      [] json.kind = "list" /\ (\E i \in DOMAIN json.items : ToString(i - 1) = path[1]) ->
           JsonAt(json.items[CHOOSE i \in DOMAIN json.items : ToString(i - 1) = path[1]], Tail(path))
      [] OTHER -> AbsentJson

RECURSIVE Replace(_, _, _)
Replace(json, path, new) ==
  IF path = <<>> THEN new
  ELSE IF json.kind = "object"
  THEN [json EXCEPT !.entries =
          [i \in DOMAIN json.entries |->
             IF json.entries[i].key = path[1]
             THEN [key |-> path[1], value |-> Replace(json.entries[i].value, Tail(path), new)]
             ELSE json.entries[i]]]
  ELSE IF json.kind = "list"
  THEN [json EXCEPT !.items =
          [i \in DOMAIN json.items |->
             IF ToString(i - 1) = path[1] THEN Replace(json.items[i], Tail(path), new) ELSE json.items[i]]]
  ELSE json

KeysOf(json) == {json.entries[i].key : i \in DOMAIN json.entries}
ObjectOf(entries) == [kind |-> "object", value |-> "", items |-> <<>>, entries |-> entries]

\* The paths of every object in the data.
RECURSIVE ObjectPaths(_, _)
ObjectPaths(json, at) ==
  CASE json.kind = "object" ->
         {at} \cup UNION {ObjectPaths(json.entries[i].value, Append(at, json.entries[i].key))
                          : i \in DOMAIN json.entries}
    [] json.kind = "list" ->
         UNION {ObjectPaths(json.items[i], Append(at, ToString(i - 1))) : i \in DOMAIN json.items}
    [] OTHER -> {}

RECURSIVE Flatten(_)
Flatten(seqs) == IF seqs = <<>> THEN <<>> ELSE Head(seqs) \o Flatten(Tail(seqs))

HasNotice(notices, id) == \E i \in DOMAIN notices : notices[i].id = id
NoticeOf(notices, id) == notices[CHOOSE i \in DOMAIN notices : notices[i].id = id]

\* §7 "Incremental Object Result": "the response position of the
\* incremental object result is the result of appending the value of this
\* subPath to the value of the path entry of the associated incremental
\* pending notice". An incremental list result's is the notice's path.
PositionOf(notices, entry) ==
  IF entry.items THEN NoticeOf(notices, entry.id).path
  ELSE NoticeOf(notices, entry.id).path \o entry.subPath

\* The data with one incremental result merged in: an object's fields added
\* to the object at its position, a list's items appended to the list.
\* Anything that doesn't fit is left out (the clauses below say why).
ApplyEntry(data, notices, entry) ==
  IF ~HasNotice(notices, entry.id) THEN data
  ELSE
    LET position == PositionOf(notices, entry)
        at == JsonAt(data, position)
    IN IF entry.items /\ at.kind = "list" /\ entry.data.kind = "list"
       THEN Replace(data, position, [at EXCEPT !.items = @ \o entry.data.items])
       ELSE IF ~entry.items /\ at.kind = "object" /\ entry.data.kind = "object"
       THEN Replace(data, position, [at EXCEPT !.entries = @ \o entry.data.entries])
       ELSE data

RECURSIVE ApplyEntries(_, _, _, _)
ApplyEntries(data, notices, entries, n) ==
  IF n = 0 THEN data
  ELSE ApplyEntry(ApplyEntries(data, notices, entries, n - 1), notices, entries[n])

\* The pending notices of payloads[1..k], and the ids completed in them.
NoticesUpTo(payloads, k) == Flatten([j \in 1..k |-> payloads[j].pending])
ClosedUpTo(payloads, k) ==
  UNION {{payloads[j].completed[i].id : i \in DOMAIN payloads[j].completed} : j \in 1..k}

\* The client's data once it has payloads[1..k]. A payload's notices are
\* read before its incremental results: §7 lets a result's notice "appear
\* ... in the same incremental stream update result".
RECURSIVE DataAfter(_, _)
DataAfter(payloads, k) ==
  IF k = 0 THEN AbsentJson
  ELSE
    LET payload == payloads[k]
        start == IF payload.hasData THEN payload.data ELSE DataAfter(payloads, k - 1)
    IN ApplyEntries(start, NoticesUpTo(payloads, k), payload.incremental, Len(payload.incremental))

\* The client's data when it reads incremental result i of payload k.
DataBefore(payloads, k, i) ==
  LET payload == payloads[k]
      start == IF payload.hasData THEN payload.data ELSE DataAfter(payloads, k - 1)
  IN ApplyEntries(start, NoticesUpTo(payloads, k), payload.incremental, i - 1)

-----------------------------------------------------------------------------
(* What the service acted on, read off the stream *)

RECURSIVE ItemsSent(_, _)
ItemsSent(entries, id) ==
  IF entries = <<>> THEN 0
  ELSE (IF Head(entries).id = id /\ Head(entries).items THEN Len(Head(entries).data.items) ELSE 0)
         + ItemsSent(Tail(entries), id)

\* A pending notice says the service "has chosen to incrementally deliver
\* data associated with a @defer or @stream directive", and no notice
\* means it didn't ("clients must assume that the GraphQL service chose not
\* to incrementally deliver this data"). So the plan is the notices. A
\* streamed list's initial items are those it has that no incremental list
\* result brought.
PlanOf(payloads) ==
  LET notices == NoticesUpTo(payloads, Len(payloads))
      final == DataAfter(payloads, Len(payloads))
      entries == Flatten([k \in DOMAIN payloads |-> payloads[k].incremental])
  IN [all |-> FALSE,
      deferred |-> {Deferred(notices[i].label, notices[i].path) : i \in DOMAIN notices},
      streamed |->
        {[label |-> notices[i].label, path |-> notices[i].path,
          initial |-> LET held == Len(JsonAt(final, notices[i].path).items)
                          sent == ItemsSent(entries, notices[i].id)
                      IN IF held > sent THEN held - sent ELSE 0]
         : i \in DOMAIN notices}]

\* What had settled when a payload was sent: the first `n` settles, each
\* [path, outcome].
OutcomesAfter(settles, n) ==
  LET upTo == Least(n, Len(settles)) IN
  [path \in {settles[i].path : i \in 1..upTo} |->
     settles[CHOOSE i \in 1..upTo : settles[i].path = path].outcome]

-----------------------------------------------------------------------------
(* §7 Response: what a valid incremental stream is *)

\* What Reference!Clauses asks of data and errors, for one piece of an
\* incremental stream: `sent` against the results that piece is made of.
\* A piece that failed has no data to send.
PieceIsComplete(results) == \A r \in results : r.kind # "pending"
ErrorsWereRaised(errors, results) ==
  \A i \in DOMAIN errors : \E r \in results : errors[i] \in r.raised
ErrorsInsideNulls(errors, results) ==
  \A i \in DOMAIN errors : \E r \in results : \E null \in r.nulls : IsPrefix(null.path, errors[i])
NullsExplained(errors, results) ==
  \A r \in results : \A null \in r.nulls : \E i \in DOMAIN errors : errors[i] \in null.cause
Unique(errors) == \A i, j \in DOMAIN errors : i # j => errors[i] # errors[j]

\* One incremental object result against the plan: `data` is the client's
\* data when it reads it, `notices` the pending notices so far. The entry
\* must be whole execution groups of the object at its position. §7: "An
\* incremental object result may be used to deliver data for response
\* fields that were contained in more than one deferred fragment", so
\* several groups in one entry are allowed, and part of a group isn't: a
\* group's data is sent whole or, when the group failed, not at all. An
\* entry with no field is no group's data.
ObjectEntry(x, data, notices, entry) ==
  LET notice == NoticeOf(notices, entry.id)
      position == PositionOf(notices, entry)
      keys == KeysOf(entry.data)
      \* The groups the entry's keys are in.
      units == {unit \in GroupsAt(x, position) : GroupKeys(x, position, unit) \cap keys # {}}
      results == {GroupResult(x, position, unit) : unit \in units}
      whole ==
        /\ keys # {}
        /\ \A key \in keys : \E unit \in units : key \in GroupKeys(x, position, unit)
        /\ \A unit \in units : GroupKeys(x, position, unit) \subseteq keys
      collected == GroupedAt(x, position)
      valueOf(key) == entry.data.entries[CHOOSE i \in DOMAIN entry.data.entries : entry.data.entries[i].key = key].value
  IN [placed |-> JsonAt(data, position).kind = "object" /\ entry.data.kind = "object",
      \* No field twice: an incremental object result delivers
      \* "additional response fields", and §6 puts each field in one
      \* execution group, executed once.
      fresh |-> keys \cap KeysOf(JsonAt(data, position)) = {} /\ Cardinality(keys) = Len(entry.data.entries),
      whole |-> whole,
      \* "the associated incremental pending notice of the incremental
      \* object result must be one of the incremental pending notice that
      \* corresponding to a fragment that contained the delivered responsive
      \* fields. If any of these incremental pending notices have a path of
      \* varying length, one of the incremental pending notices with the
      \* longest path must be chosen". And "The associated incremental
      \* pending notice must be associated with a @defer directive".
      owner |->
        /\ DefersKnownAt(x, notice.label, notice.path)
        /\ \A unit \in units :
             /\ Deferred(notice.label, notice.path) \in FragmentsOf(unit)
             /\ \A other \in FragmentsOf(unit) : Len(other.path) <= Len(notice.path),
      complete |-> PieceIsComplete(results),
      matches |->
        \A unit \in units :
          LET result == GroupResult(x, position, unit) IN
          result.kind = "value" =>
            \A i \in DOMAIN result.json.entries :
              result.json.entries[i].key \in keys =>
                SameJson(valueOf(result.json.entries[i].key), result.json.entries[i].value),
      failed |-> \E r \in results : r.kind = "error",
      \* Each group's fields in its collected order, and the groups of one
      \* entry together in the order of the object's collected fields.
      ordered |->
        /\ \A unit \in units :
             LET result == GroupResult(x, position, unit) IN
             (result.kind = "value" /\ GroupKeys(x, position, unit) \subseteq keys) =>
               LET mine == SelectSeq(entry.data.entries, LAMBDA e : e.key \in GroupKeys(x, position, unit))
               IN SameJson(ObjectOf(mine), result.json) => mine = result.json.entries
        /\ (whole /\ Cardinality(keys) = Len(entry.data.entries)) =>
             [i \in DOMAIN entry.data.entries |-> entry.data.entries[i].key]
               = SelectSeq([i \in DOMAIN collected |-> collected[i].key], LAMBDA key : key \in keys),
      results |-> results]

\* One incremental list result: `held` items of the list are with the
\* client, and the entry's are the next ones, in order. An item that
\* raised out of itself failed the stream, and isn't sent.
ItemsEntry(x, data, notices, entry) ==
  LET notice == NoticeOf(notices, entry.id)
      path == notice.path
      held == Len(JsonAt(data, path).items)
      count == Len(entry.data.items)
      length == IF path \in DOMAIN x.O THEN x.O[path].length ELSE 0
      results == {ItemResult(x, path, held + i - 1) : i \in 1..Least(count, length - held)}
  IN [placed |-> JsonAt(data, path).kind = "list" /\ entry.data.kind = "list" /\ entry.subPath = <<>>,
      fresh |-> TRUE,
      whole |-> held + count <= length,
      owner |-> StreamKnownAt(x, notice.label, path),
      complete |-> PieceIsComplete(results),
      matches |->
        \A i \in 1..Least(count, length - held) :
          LET result == ItemResult(x, path, held + i - 1) IN
          result.kind \notin {"error", "pending"} => SameJson(entry.data.items[i], result.json),
      failed |-> \E r \in results : r.kind = "error",
      ordered |->
        \A i \in 1..Least(count, length - held) :
          LET result == ItemResult(x, path, held + i - 1) IN
          (result.kind \notin {"error", "pending"} /\ SameJson(entry.data.items[i], result.json))
            => entry.data.items[i] = result.json,
      results |-> results]

EntryView(x, data, notices, entry) ==
  IF entry.items THEN ItemsEntry(x, data, notices, entry) ELSE ObjectEntry(x, data, notices, entry)

\* Whether every execution group of a deferred fragment, at every object of
\* the data at the end of the stream (`last` and `final`), is in `now`.
FragmentIsDelivered(last, final, now, notice) ==
  LET fragment == Deferred(notice.label, notice.path)
  IN \A path \in ObjectPaths(final, <<>>) :
       \A unit \in {u \in GroupsAt(last, path) : fragment \in FragmentsOf(u)} :
         GroupKeys(last, path, unit) \subseteq KeysOf(JsonAt(now, path))

\* The execution groups of a deferred fragment at every object that has
\* settled, each with the object's path.
GroupsOf(x, fragment) ==
  UNION {{[path |-> path, unit |-> unit] : unit \in {u \in GroupsAt(x, path) : fragment \in FragmentsOf(u)}}
         : path \in {<<>>} \cup DOMAIN x.O}

\* A completion notice whose errors can't be read: the kit gives it none,
\* and a real one has at least one. Nothing is asked of its errors.
Unread(completion) == completion.failed /\ completion.errors = <<>>

\* Whether a completion notice with errors reports the failure of a group
\* that `other`, a fragment completed without errors, is in too. A
\* group that failed failed every fragment it is in.
\* (Notices of one label and path can't be told apart, so they don't
\* contradict each other.)
Contradicts(x, notice, completion, other) ==
  LET fragment == Deferred(notice.label, notice.path)
      reported(g) ==
        LET result == GroupResult(x, g.path, g.unit) IN
        result.kind = "error" /\ \E i \in DOMAIN completion.errors : completion.errors[i] \in result.cause
  IN fragment # other /\ \E g \in GroupsOf(x, fragment) : other \in FragmentsOf(g.unit) /\ reported(g)

\* An incremental completion notice against the plan, with the client's
\* data once it has read the payload the notice is in.
\*
\* Without errors: "The corresponding data must have been completed in the
\* same initial incremental stream result or incremental stream update
\* result in which this incremental completion notice appears", or before
\* it. For a deferred fragment that is every execution group it is in, at
\* every object the client has; for a stream, every item of the list.
\* An object may also come after the notice, and the groups of the fragment
\* there were its data too. So the groups are those at every object of the
\* data at the end of the stream (`last` and `final`), and each must be in
\* the client's data when it reads the notice: also a group that another
\* fragment shares and delivers later, under its own id.
\*
\* With errors: "the delivery of the data from the associated incremental
\* pending notice has failed, due to an execution error propagating to a
\* parent response position ... The errors entry must contain these
\* execution errors." So a group the fragment is in failed, or the next
\* item of the list or one after it did, the errors were raised in what
\* failed, and one of them is a cause. Not necessarily every one:
\* Reference.tla's nullsExplained is as strict about a null. The group may
\* be at any object that has settled by the notice (`x`), also one the
\* client gets later, or never, because what brings it fails: no data of a
\* failed fragment is sent, so nothing has to wait for the object, and a
\* service that fails the fragment can't know what becomes of it.
CompletionHolds(x, data, last, final, notice, completion, isStream) ==
  IF isStream
  THEN
    LET path == notice.path
        held == Len(JsonAt(data, path).items)
        length == IF path \in DOMAIN x.O THEN x.O[path].length ELSE 0
        failures == {r \in {ItemResult(x, path, i - 1) : i \in (held + 1)..length} : r.kind = "error"}
    IN IF completion.failed
       THEN /\ \E r \in failures : \E i \in DOMAIN completion.errors : completion.errors[i] \in r.cause
            /\ ErrorsWereRaised(completion.errors, failures)
       ELSE held = length
  ELSE
    LET fragment == Deferred(notice.label, notice.path)
        failures == {r \in {GroupResult(x, g.path, g.unit) : g \in GroupsOf(x, fragment)} : r.kind = "error"}
    IN IF completion.failed
       THEN /\ \E r \in failures : \E i \in DOMAIN completion.errors : completion.errors[i] \in r.cause
            /\ ErrorsWereRaised(completion.errors, failures)
       ELSE FragmentIsDelivered(last, final, data, notice)

\* A stream of payloads is valid for a fixture and the resolvers that
\* settled along the way. Each clause is named, as in Reference!Clauses,
\* and those that say of a piece of data what Reference!Clauses says of a
\* response have its names.
\*
\*   complete           each piece of data was complete when it was sent:
\*                      the initial result, an execution group, an item.
\*   dataMatches        each piece is what its fields completed to, at the
\*                      position its notice and subPath name, with no field
\*                      the client already has, whole execution groups and
\*                      the list's next items in order; a group or an item
\*                      that failed isn't sent.
\*   keyOrder           each piece's keys are in collected field order,
\*                      also when it holds several groups (a SHOULD, as in
\*                      Reference.tla).
\*   errorsWereRaised   every error beside a piece of data was raised in it.
\*   errorPathsUnique   no two errors of the initial result and the
\*                      incremental results share a path, nor two of one
\*                      completion notice. (Two fragments that fail on one
\*                      error each report it.)
\*   errorsInsideNulls  every such error is inside a null of its piece.
\*   nullsExplained     every null an error caused in a piece is reported
\*                      with it.
\*   pendingIdUnique    "The id value must be unique across the entire
\*                      incremental stream response."
\*   pendingKnown       each pending notice is for a @defer or a @stream
\*                      that is on, at a position the client has by the
\*                      end of the notice's payload (an object, or the
\*                      list), and no directive is announced at one
\*                      position more often than it has defer usages there
\*                      (once, for nearly every @defer and every @stream).
\*   initialCount       "the GraphQL service must initially include at
\*                      least as many list items as the value of
\*                      initialCount", or the whole list if it is shorter.
\*   incrementalKnown   each incremental result has the id of a pending
\*                      notice of its payload or an earlier one, not
\*                      completed in an earlier one.
\*   incrementalOwner   an incremental object result's notice is for a
\*                      @defer, a fragment its fields are in, with the
\*                      longest path among them; an incremental list
\*                      result's is for a @stream.
\*   completedKnown     each completion notice has the id of a pending
\*                      notice of its payload or an earlier one, and each
\*                      id is completed once.
\*   completedMatches   a completion notice without errors comes when all
\*                      the data is with the client, the fragment's data at
\*                      objects that come later included; one with errors
\*                      comes when it failed, with an error that failed it
\*                      (CompletionHolds), and no other fragment that the
\*                      failure is in completes without errors.
\*   pendingCompleted   every pending notice is completed by the end. No
\*                      sentence of §7 says so (a notice only says clients
\*                      "should expect the associated data"); it is what
\*                      §6's GROUP_SUCCESS, GROUP_FAILURE, STREAM_SUCCESS
\*                      and STREAM_FAILURE do, each appending a completed
\*                      entry, and the proposal's Appendix E Example 1
\*                      breaks it (docs/incremental-delivery.md).
\*   hasNext            "The value of hasNext must be true for all but the
\*                      last response in the incremental stream."
StreamClauses(fx, settles, payloads) ==
  LET plan == PlanOf(payloads)
      X(k) == Ctx(fx, OutcomesAfter(settles, payloads[k].after), plan)
      notices(k) == NoticesUpTo(payloads, k)
      all == notices(Len(payloads))
      initial == InitialResult(X(1))
      \* Each incremental result of each payload, with its view, if its id
      \* is that of a notice.
      known(k, i) == HasNotice(notices(k), payloads[k].incremental[i].id)
      view(k, i) == EntryView(X(k), DataBefore(payloads, k, i), notices(k), payloads[k].incremental[i])
      everyEntry(Holds(_, _)) ==
        \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].incremental : known(k, i) => Holds(k, i)
      isStream(k, notice) == StreamKnownAt(X(k), notice.label, notice.path)
      isDefer(k, notice) == DefersKnownAt(X(k), notice.label, notice.path)
      sent == payloads[1].errors \o Flatten([k \in DOMAIN payloads |->
                Flatten([i \in DOMAIN payloads[k].incremental |-> payloads[k].incremental[i].errors])])
  IN
  [complete |->
     /\ initial.kind # "pending"
     /\ everyEntry(LAMBDA k, i : view(k, i).complete),
   dataMatches |->
     /\ payloads[1].hasData /\ SameJson(payloads[1].data, initial.json)
     /\ everyEntry(LAMBDA k, i :
          LET v == view(k, i) IN v.placed /\ v.fresh /\ v.whole /\ v.matches /\ ~v.failed),
   keyOrder |->
     /\ ~SameJson(payloads[1].data, initial.json) \/ payloads[1].data = initial.json
     /\ everyEntry(LAMBDA k, i : view(k, i).ordered),
   errorsWereRaised |->
     /\ ErrorsWereRaised(payloads[1].errors, {initial})
     /\ everyEntry(LAMBDA k, i : ErrorsWereRaised(payloads[k].incremental[i].errors, view(k, i).results)),
   errorPathsUnique |->
     /\ Unique(sent)
     /\ \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].completed :
          Unique(payloads[k].completed[i].errors),
   errorsInsideNulls |->
     /\ ErrorsInsideNulls(payloads[1].errors, {initial})
     /\ everyEntry(LAMBDA k, i :
          LET v == view(k, i) IN
          v.failed \/ ErrorsInsideNulls(payloads[k].incremental[i].errors, v.results)),
   nullsExplained |->
     /\ NullsExplained(payloads[1].errors, {initial})
     /\ everyEntry(LAMBDA k, i :
          LET v == view(k, i) IN
          v.failed \/ NullsExplained(payloads[k].incremental[i].errors, v.results)),
   pendingIdUnique |-> \A i, j \in DOMAIN all : i # j => all[i].id # all[j].id,
   pendingKnown |->
     /\ \A i \in DOMAIN all :
          Cardinality({j \in DOMAIN all : all[j].label = all[i].label /\ all[j].path = all[i].path})
            <= Most(1, UsagesOf(X(Len(payloads)), all[i].label, all[i].path))
     /\ \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].pending :
          LET notice == payloads[k].pending[i]
              at == JsonAt(DataAfter(payloads, k), notice.path)
          IN \/ isStream(k, notice) /\ at.kind = "list"
             \/ isDefer(k, notice) /\ at.kind = "object",
   initialCount |->
     \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].pending :
       LET notice == payloads[k].pending[i]
           position == PositionAt(X(k), notice.path)
       IN isStream(k, notice) =>
            \A s \in StreamsAt(X(k), notice.path, position.details) :
              s.initial >= Least(position.details[1].field.stream.initialCount, X(k).O[notice.path].length),
   incrementalKnown |->
     \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].incremental :
       /\ known(k, i)
       /\ payloads[k].incremental[i].id \notin ClosedUpTo(payloads, k - 1),
   incrementalOwner |-> everyEntry(LAMBDA k, i : view(k, i).owner),
   completedKnown |->
     /\ \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].completed :
          /\ HasNotice(notices(k), payloads[k].completed[i].id)
          /\ payloads[k].completed[i].id \notin ClosedUpTo(payloads, k - 1)
          /\ \A j \in DOMAIN payloads[k].completed :
               i # j => payloads[k].completed[i].id # payloads[k].completed[j].id,
   completedMatches |->
     LET succeeded == {Deferred(n.label, n.path) : n \in
           UNION {{NoticeOf(notices(k), payloads[k].completed[i].id) :
                     i \in {j \in DOMAIN payloads[k].completed :
                              /\ ~payloads[k].completed[j].failed
                              /\ HasNotice(notices(k), payloads[k].completed[j].id)}} : k \in DOMAIN payloads}}
     IN
     \A k \in DOMAIN payloads : \A i \in DOMAIN payloads[k].completed :
       LET completion == payloads[k].completed[i] IN
       (HasNotice(notices(k), completion.id) /\ ~Unread(completion)) =>
         LET notice == NoticeOf(notices(k), completion.id) IN
         (isStream(k, notice) \/ isDefer(k, notice)) =>
           /\ CompletionHolds(X(k), DataAfter(payloads, k),
                              X(Len(payloads)), DataAfter(payloads, Len(payloads)),
                              notice, completion, isStream(k, notice))
           /\ (completion.failed /\ ~isStream(k, notice)) =>
                \A other \in succeeded : ~Contradicts(X(k), notice, completion, other),
   pendingCompleted |->
     \A i \in DOMAIN all : all[i].id \in ClosedUpTo(payloads, Len(payloads)),
   hasNext |-> \A k \in DOMAIN payloads : payloads[k].hasNext = (k < Len(payloads))]

FailedStreamClauses(fx, settles, payloads) ==
  LET clauses == StreamClauses(fx, settles, payloads) IN
  {name \in DOMAIN clauses : ~clauses[name]}

ValidStream(fx, settles, payloads) == FailedStreamClauses(fx, settles, payloads) = {}

====
