// Bugs planted in Incremental.tla's reading of the incremental delivery
// proposal (graphql-spec#1110). scripts/check.mjs checks each against
// IncrementalVectors.tla with only `property` enabled, and the last three
// against IncrementalIgnored.tla: with no directive acted on, the module
// must still be Reference.tla.
const file = "Incremental.tla";
const module = "IncrementalVectors.tla";

// A clause of StreamClauses that always holds.
const clauseAlwaysHolds = (clause, property) => ({
  name: `${clause} always holds`,
  find: `   ${clause} |->`,
  replace: `   ${clause} |-> TRUE \\/`,
  property,
});

const mutants = [
  // What turns a directive off, and what the service acted on.
  {
    name: "a variable that is false doesn't turn @defer or @stream off",
    find: 'IN condition.variable \\in DOMAIN scoped /\\ scoped[condition.variable] = "false"',
    replace: "IN FALSE",
    property: "DeferredFragmentsHold",
  },
  {
    name: "every @defer that is on is deferred, whatever the service announced",
    find: "  /\\ (x.plan.all \\/ Deferred(selection.defer.label, path) \\in x.plan.deferred)\n",
    replace: "",
    property: "ExecutionPlansHold",
  },
  // Field collection.
  {
    name: "a fragment deferred inside another isn't its child",
    find: "                                     THEN Append(usage, Deferred(selection.defer.label, path))",
    replace: "                                     THEN <<Deferred(selection.defer.label, path)>>",
    property: "ExecutionPlansHold",
  },
  {
    name: "a deferred visit of a fragment hides a later visit that isn't deferred",
    find: '                           ELSE IF Visit(selection.name, FALSE, "") \\in acc.visited \\/ visit \\in acc.visited THEN acc',
    replace: "                           ELSE IF \\E v \\in acc.visited : v.name = selection.name THEN acc",
    property: "ExecutionPlansHold",
  },
  {
    name: "a fragment spread under one @defer isn't collected again under another",
    find: "                              IF defers THEN Visit(selection.name, TRUE, selection.defer.label)",
    replace: '                              IF defers THEN Visit(selection.name, TRUE, "")',
    property: "ExecutionPlansHold",
  },
  {
    name: "a field's sub-selections forget the fragment the field was deferred in",
    find: "                             details[i].fragmentVariables, details[i].usage, 1,",
    replace: "                             details[i].fragmentVariables, NoUsage, 1,",
    property: "DeferredFragmentsHold",
  },
  // The execution plan.
  {
    name: "a field also selected outside every @defer is still deferred",
    find: "  LET all == {details[i].usage : i \\in DOMAIN details} IN\n  IF NoUsage \\in all THEN {}",
    replace: "  LET all == {details[i].usage : i \\in DOMAIN details} \\ {NoUsage} IN\n  IF NoUsage \\in all THEN {}",
    property: "DeferredFragmentsHold",
  },
  {
    name: "a field of a fragment and of one deferred inside it belongs to both",
    find: "  ELSE {u \\in all : ~\\E v \\in all : IsAncestor(v, u)}",
    replace: "  ELSE all",
    property: "ExecutionPlansHold",
  },
  {
    name: "a unit executes every field of its objects, deferred or not",
    find: "Mine(grouped, unit) == SelectSeq(grouped, LAMBDA g : FilteredUsages(g.fields) = unit)",
    replace: "Mine(grouped, unit) == grouped",
    property: "DeferredFragmentsHold",
  },
  // @stream.
  {
    name: "a streamed list completes all its items with the list",
    find: "  IF ~outer \\/ StreamsAt(x, path, details) = {} THEN length\n",
    replace: "  IF TRUE THEN length\n",
    property: "StreamsHold",
  },
  {
    name: "a streamed list's initial items are all the client ends up with",
    find: "                      IN IF held > sent THEN held - sent ELSE 0]",
    replace: "                      IN held]",
    property: "StreamsHold",
  },
  {
    name: "an item that fails a stream may still be sent",
    find: '      failed |-> \\E r \\in results : r.kind = "error",\n      ordered |->\n        \\A i \\in 1..Least(count, length - held) :',
    replace: "      failed |-> FALSE,\n      ordered |->\n        \\A i \\in 1..Least(count, length - held) :",
    property: "StreamsHold",
  },
  {
    name: "an incremental list result may bring more items than the list has",
    find: "      whole |-> held + count <= length,",
    replace: "      whole |-> TRUE,",
    property: "StreamsHold",
  },
  {
    name: "a stream is completed before its last item",
    find: "       ELSE held = length\n",
    replace: "       ELSE TRUE\n",
    property: "StreamsHold",
  },
  {
    name: "a stream may fail on an error that stayed inside a nullable item",
    find: '        failures == {r \\in {ItemResult(x, path, i - 1) : i \\in (held + 1)..length} : r.kind = "error"}',
    replace: '        failures == {r \\in {ItemResult(x, path, i - 1) : i \\in (held + 1)..length} : r.raised # {}}',
    property: "StreamsHold",
  },
  {
    name: "a list inside a streamed field's value may be streamed too",
    find: "  /\\ path # <<>> /\\ position.exists /\\ position.details # <<>> /\\ ~position.item\n",
    replace: "  /\\ path # <<>> /\\ position.exists /\\ position.details # <<>>\n",
    property: "StreamsHold",
  },
  // What had settled.
  {
    name: "a payload is checked against everything that settled, not what had when it was sent",
    find: "  LET upTo == Least(n, Len(settles)) IN",
    replace: "  LET upTo == Len(settles) IN",
    property: "DeferredFragmentsHold",
  },
  // Incremental object results.
  {
    name: "an incremental object result may bring part of an execution group",
    find: "        /\\ \\A unit \\in units : GroupKeys(x, position, unit) \\subseteq keys\n",
    replace: "",
    property: "ExecutionPlansHold",
  },
  {
    name: "a field may be sent twice",
    find: "      fresh |-> keys \\cap KeysOf(JsonAt(data, position)) = {} /\\ Cardinality(keys) = Len(entry.data.entries),",
    replace: "      fresh |-> TRUE,",
    property: "ExecutionPlansHold",
  },
  {
    name: "a failed execution group's data may be sent",
    find: '      failed |-> \\E r \\in results : r.kind = "error",\n      \\* Each group\'s fields',
    replace: "      failed |-> FALSE,\n      \\* Each group's fields",
    property: "DeferredFragmentsHold",
  },
  {
    name: "an incremental object result may come under any fragment's id",
    find: "          /\\ Deferred(notice.label, notice.path) \\in FragmentsOf(unit)\n",
    replace: "          /\\ TRUE\n",
    property: "ExecutionPlansHold",
  },
  {
    name: "an incremental object result needn't come under the notice with the longest path",
    find: "          /\\ \\A other \\in FragmentsOf(unit) : Len(other.path) <= Len(notice.path),",
    replace: "          /\\ TRUE,",
    property: "ExecutionPlansHold",
  },
  {
    name: "an incremental object result's subPath is ignored",
    find: "  ELSE NoticeOf(notices, entry.id).path \\o entry.subPath",
    replace: "  ELSE NoticeOf(notices, entry.id).path",
    property: "ExecutionPlansHold",
  },
  // Completion notices.
  {
    name: "a fragment may be completed with errors though nothing failed",
    find: "       THEN /\\ \\E r \\in failures : \\E i \\in DOMAIN completion.errors : completion.errors[i] \\in r.cause\n            /\\ ErrorsWereRaised(completion.errors, failures)\n       ELSE FragmentIsDelivered",
    replace: "       THEN TRUE\n       ELSE FragmentIsDelivered",
    property: "DeferredFragmentsHold",
  },
  {
    name: "a fragment may be completed before all its data is with the client",
    find: "       ELSE FragmentIsDelivered(last, final, data, notice)",
    replace: "       ELSE TRUE",
    property: "DeferredFragmentsHold",
  },
  {
    name: "a fragment is complete once the fields at its own position are there, whatever it adds deeper",
    find: "  IN \\A path \\in ObjectPaths(final, <<>>) :",
    replace: "  IN \\A path \\in {notice.path} :",
    property: "ExecutionPlansHold",
  },
  {
    name: "of two fragments that share a failed group, one may be completed without errors",
    find: "       \\A unit \\in {u \\in GroupsAt(last, path) : fragment \\in FragmentsOf(u)} :",
    replace: "       \\A unit \\in {u \\in GroupsAt(last, path) : FragmentsOf(u) = {fragment}} :",
    property: "ExecutionPlansHold",
  },
  {
    name: "a fragment completed before an object of its data came owes nothing there",
    find: "  IN \\A path \\in ObjectPaths(final, <<>>) :",
    replace: "  IN \\A path \\in ObjectPaths(now, <<>>) :",
    property: "ExecutionPlansHold",
  },
  {
    name: "a fragment can't fail before the object its data goes in has come",
    find: "GroupResult(x, g.path, g.unit) : g \\in GroupsOf(x, fragment)}",
    replace: "GroupResult(x, g.path, g.unit) : g \\in {h \\in GroupsOf(x, fragment) : h.path \\in ObjectPaths(data, <<>>)}}",
    property: "ExecutionPlansHold",
  },
  {
    name: "a fragment can't fail at an object the client never gets",
    find: "GroupResult(x, g.path, g.unit) : g \\in GroupsOf(x, fragment)}",
    replace: "GroupResult(x, g.path, g.unit) : g \\in {h \\in GroupsOf(x, fragment) : h.path \\in ObjectPaths(final, <<>>)}}",
    property: "ExecutionPlansHold",
  },
  {
    name: "of two fragments that share a failed group, one may complete without errors",
    find: "~Contradicts(X(k), notice, completion, other)",
    replace: "TRUE",
    property: "ExecutionPlansHold",
  },
  {
    name: "errors of a completion notice that can't be read are judged all the same",
    find: "Unread(completion) == completion.failed /\\ completion.errors = <<>>",
    replace: "Unread(completion) == FALSE",
    property: "ExecutionPlansHold",
  },
  {
    name: "a fragment may be completed before its data, if another fragment that shares it brings it later",
    find: "         GroupKeys(last, path, unit) \\subseteq KeysOf(JsonAt(now, path))",
    replace: "         GroupKeys(last, path, unit) \\subseteq KeysOf(JsonAt(final, path))",
    property: "ExecutionPlansHold",
  },
  {
    name: "an incremental object result may have no field",
    find: "        /\\ keys # {}\n",
    replace: "",
    property: "DeferredFragmentsHold",
  },
  {
    name: "an incremental object result may come under a @stream's id",
    find: "        /\\ DefersKnownAt(x, notice.label, notice.path)\n        /\\ \\A unit \\in units :",
    replace: "        /\\ \\A unit \\in units :",
    property: "StreamsHold",
  },
  {
    name: "the groups of one incremental object result may come in any order",
    find: "        /\\ (whole /\\ Cardinality(keys) = Len(entry.data.entries)) =>",
    replace: "        /\\ FALSE =>",
    property: "ExecutionPlansHold",
  },
  // The visited fragment state.
  {
    name: "a fragment spread plainly inside a @defer counts as visited outside every @defer",
    find: "                              ELSE IF usage # NoUsage THEN Visit(selection.name, TRUE, FragmentOf(usage).label)\n",
    replace: "",
    property: "ExecutionPlansHold",
  },
  {
    name: "a fragment visited outside every @defer is collected again by a deferred spread",
    find: '                           ELSE IF Visit(selection.name, FALSE, "") \\in acc.visited \\/ visit \\in acc.visited THEN acc',
    replace: "                           ELSE IF visit \\in acc.visited THEN acc",
    property: "ExecutionPlansHold",
  },
  // Streams.
  {
    name: "a streamed item is completed with the initial result's fields, whatever fragment its list is in",
    find: "  UnitPosition(x, FilteredUsages(position.details), Append(path, ToString(index)),",
    replace: "  UnitPosition(x, {}, Append(path, ToString(index)),",
    property: "StreamsHold",
  },
  {
    name: "the key order of a streamed item isn't checked",
    find: "            => entry.data.items[i] = result.json,",
    replace: "            => TRUE,",
    property: "StreamsHold",
  },
  {
    name: "a failed stream may be completed with any error",
    find: "       THEN /\\ \\E r \\in failures : \\E i \\in DOMAIN completion.errors : completion.errors[i] \\in r.cause\n            /\\ ErrorsWereRaised(completion.errors, failures)\n       ELSE held = length",
    replace: "       THEN failures # {}\n       ELSE held = length",
    property: "StreamsHold",
  },
  // Pending notices.
  {
    name: "a @defer reached through two defer usages may be announced only once",
    find: "            <= Most(1, UsagesOf(X(Len(payloads)), all[i].label, all[i].path))",
    replace: "            <= 1",
    property: "NoticesHold",
  },
  {
    name: "a directive may be announced any number of times at one position",
    find: "            <= Most(1, UsagesOf(X(Len(payloads)), all[i].label, all[i].path))",
    replace: "            <= 9",
    property: "NoticesHold",
  },
  {
    name: "only the @defers the service announced count towards a directive's usages",
    find: "  LET grouped == GroupedAt([x EXCEPT !.plan.all = TRUE], path)",
    replace: "  LET grouped == GroupedAt(x, path)",
    property: "NoticesHold",
  },
  {
    name: "one id may be completed twice in one result",
    find: "          /\\ \\A j \\in DOMAIN payloads[k].completed :\n               i # j => payloads[k].completed[i].id # payloads[k].completed[j].id,",
    replace: "          /\\ TRUE,",
    property: "NoticesHold",
  },
  {
    name: "a pending notice may name a @defer that isn't at its position, or is off",
    find: "    \\E u \\in DOMAIN usage : usage[u] = Deferred(label, path)\n",
    replace: "    TRUE\n",
    property: "NoticesHold",
  },
  {
    name: "a pending notice may come before the client has its position",
    find: '             \\/ isDefer(k, notice) /\\ at.kind = "object",',
    replace: "             \\/ isDefer(k, notice),",
    property: "NoticesHold",
  },
  {
    name: "an incremental result may come after its notice was completed",
    find: "       /\\ payloads[k].incremental[i].id \\notin ClosedUpTo(payloads, k - 1),",
    replace: "       /\\ TRUE,",
    property: "NoticesHold",
  },
  {
    name: "a notice may be completed twice",
    find: "          /\\ payloads[k].completed[i].id \\notin ClosedUpTo(payloads, k - 1)\n",
    replace: "",
    property: "NoticesHold",
  },
  // Errors.
  {
    name: "two completion notices may not report the same error",
    find: "sent == payloads[1].errors \\o Flatten([k \\in DOMAIN payloads |->\n                Flatten([i \\in DOMAIN payloads[k].incremental |-> payloads[k].incremental[i].errors])])",
    replace:
      "sent == payloads[1].errors \\o Flatten([k \\in DOMAIN payloads |->\n                Flatten([i \\in DOMAIN payloads[k].incremental |-> payloads[k].incremental[i].errors])\n                  \\o Flatten([i \\in DOMAIN payloads[k].completed |-> payloads[k].completed[i].errors])])",
    property: "ExecutionPlansHold",
  },
  {
    name: "a completion notice may repeat an error",
    find: "          Unique(payloads[k].completed[i].errors),",
    replace: "          TRUE,",
    property: "ErrorsHold",
  },
  {
    name: "errors beside an incremental result aren't checked against what was raised in it",
    find: "     /\\ everyEntry(LAMBDA k, i : ErrorsWereRaised(payloads[k].incremental[i].errors, view(k, i).results)),",
    replace: "     /\\ TRUE,",
    property: "ErrorsHold",
  },
  {
    name: "a null an error caused inside an incremental result needn't be reported",
    find: "          v.failed \\/ NullsExplained(payloads[k].incremental[i].errors, v.results)),",
    replace: "          TRUE),",
    property: "ErrorsHold",
  },
  // The proposal's own examples.
  {
    name: "a stream needn't be completed (Appendix E, Example 1, as printed)",
    find: "     \\A i \\in DOMAIN all : all[i].id \\in ClosedUpTo(payloads, Len(payloads)),",
    replace: "     \\A i \\in DOMAIN all : all[i].id \\in ClosedUpTo(payloads, Len(payloads)) \\/ StreamKnownAt(X(Len(payloads)), all[i].label, all[i].path),",
    property: "ProposalExamplesHold",
  },
  {
    name: "data both fragments contain may only come under the first one's id (Appendix E, Example 2)",
    find: "          /\\ Deferred(notice.label, notice.path) \\in FragmentsOf(unit)\n",
    replace: "          /\\ \\A other \\in FragmentsOf(unit) : other = Deferred(notice.label, notice.path) \\/ notice.label = \"homeWorldDefer\"\n",
    property: "ProposalExamplesHold",
  },
  // Every clause counts.
  clauseAlwaysHolds("complete", "DeferredFragmentsHold"),
  clauseAlwaysHolds("dataMatches", "DeferredFragmentsHold"),
  clauseAlwaysHolds("keyOrder", "ErrorsHold"),
  clauseAlwaysHolds("errorsWereRaised", "ErrorsHold"),
  clauseAlwaysHolds("errorPathsUnique", "ErrorsHold"),
  clauseAlwaysHolds("errorsInsideNulls", "ErrorsHold"),
  clauseAlwaysHolds("nullsExplained", "ErrorsHold"),
  clauseAlwaysHolds("pendingIdUnique", "NoticesHold"),
  clauseAlwaysHolds("pendingKnown", "NoticesHold"),
  clauseAlwaysHolds("initialCount", "StreamsHold"),
  clauseAlwaysHolds("incrementalKnown", "NoticesHold"),
  clauseAlwaysHolds("incrementalOwner", "ExecutionPlansHold"),
  clauseAlwaysHolds("completedKnown", "NoticesHold"),
  clauseAlwaysHolds("completedMatches", "StreamsHold"),
  clauseAlwaysHolds("pendingCompleted", "NoticesHold"),
  clauseAlwaysHolds("hasNext", "NoticesHold"),
];

// With nothing acted on, each of these makes Incremental.tla differ from
// Reference.tla on some fixture and some set of resolver outcomes.
const ignored = [
  {
    name: "the proposal's field collection doesn't read @skip and @include",
    find: "          IF ~IsIncluded(fx, selection, fragmentVariables) THEN acc\n",
    replace: "          IF FALSE THEN acc\n",
  },
  {
    name: "a @defer that is on defers its fragment though the service announced nothing",
    find: "  /\\ (x.plan.all \\/ Deferred(selection.defer.label, path) \\in x.plan.deferred)\n",
    replace: "",
  },
  {
    name: "a list with @stream completes only its initialCount items though the service doesn't stream it",
    find: "  IF ~outer \\/ StreamsAt(x, path, details) = {} THEN length\n  ELSE Least(length, (CHOOSE s \\in StreamsAt(x, path, details) : TRUE).initial)",
    replace:
      "  IF ~outer \\/ ~details[1].field.stream.present THEN length\n  ELSE Least(length, details[1].field.stream.initialCount)",
  },
].map((m) => ({ ...m, module: "IncrementalIgnored.tla", property: "IgnoringDeferAndStreamIsExecuteQuery" }));

export default [...mutants, ...ignored].map((m) => ({ file, module, ...m }));
