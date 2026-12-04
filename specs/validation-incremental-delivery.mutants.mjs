// Bugs planted in Validation.tla's reading of the incremental delivery
// proposal (@defer and @stream, graphql-spec's incremental-integration
// branch at 506e6b2101cc). Each is caught by the one property it names:
// IncrementalDeliveryExamplesHold unless it says otherwise. They live apart
// from validation.mutants.mjs because scripts/differential-validation.mjs
// runs those against September 2026's documents, none of which uses either
// directive.
//
// The differential plants these too, against its documents with the two
// directives and graphql-js 17: `rules` names the rules whose cases must
// then disagree. (For the two definitions those are September 2026's rules:
// the differential gives the reference graphql-js's schema without the
// directives, and the reference adds its own.) A mutant without `rules` is
// one only the examples catch: graphql-js 17.1.0 has no document that tells
// it from the reference, or the differential doesn't run its operator.
// Where a mutant is what graphql-js 17.1.0 does, its name says so.

const file = "Validation.tla";
const examples = "IncrementalDeliveryExamplesHold";

const MERGING = ["FieldSelectionMerging"];
const ROOT = ["DeferAndStreamDirectivesAreUsedOnValidRootField"];
const OPERATIONS = ["DeferAndStreamDirectivesAreUsedInValidOperations"];
const LABELS = ["DeferAndStreamDirectiveLabelsAreUnique"];
const LISTS = ["StreamDirectivesAreUsedOnListFields"];

export default [
  // §5.3.2 Field Selection Merging: HasNoOverlappingStreams
  {
    name: "two fields overlap only when both are streamed",
    find: 'HasNoOverlappingStreams(a, b) == ~Provides(a.selection, "stream") /\\ ~Provides(b.selection, "stream")',
    replace: 'HasNoOverlappingStreams(a, b) == ~(Provides(a.selection, "stream") /\\ Provides(b.selection, "stream"))',
    rules: MERGING,
  },
  {
    name: "two fields with the same @stream directive don't overlap",
    find: 'HasNoOverlappingStreams(a, b) == ~Provides(a.selection, "stream") /\\ ~Provides(b.selection, "stream")',
    replace:
      'HasNoOverlappingStreams(a, b) ==\n  \\/ ~Provides(a.selection, "stream") /\\ ~Provides(b.selection, "stream")\n  \\/ DirectivesNamed(a.selection, {"stream"}) = DirectivesNamed(b.selection, {"stream"})',
    rules: MERGING,
  },
  {
    name: "@stream(if: false) is no stream",
    find: 'HasNoOverlappingStreams(a, b) == ~Provides(a.selection, "stream") /\\ ~Provides(b.selection, "stream")',
    replace:
      'HasNoOverlappingStreams(a, b) ==\n  \\A d \\in DirectivesNamed(a.selection, {"stream"}) \\cup DirectivesNamed(b.selection, {"stream"}) :\n    IsBoolean(ArgumentNamed(d, "if"), "false")',
    rules: MERGING,
  },
  {
    name: "streams are compared only where both fields may apply to one object",
    find: "      /\\ HasNoOverlappingStreams(a, b)\n      /\\ MayBothApply(S, a, b) =>",
    replace: "      /\\ MayBothApply(S, a, b) => HasNoOverlappingStreams(a, b)\n      /\\ MayBothApply(S, a, b) =>",
    rules: MERGING,
  },
  {
    name: "streams aren't compared in the merged set of two fields",
    find: "(fuel > 0 => StreamsCanMerge(S, D, StreamSubfieldsOf(S, D, a) \\cup StreamSubfieldsOf(S, D, b), fuel - 1))",
    replace: "TRUE",
    rules: MERGING,
  },
  {
    name: "streams below fields on two object types are compared too (graphql-js 17.1)",
    find: "      /\\ MayBothApply(S, a, b) =>\n           (fuel > 0 => StreamsCanMerge(",
    replace: "      /\\ TRUE =>\n           (fuel > 0 => StreamsCanMerge(",
    rules: MERGING,
  },
  {
    name: "a streamed field overlaps itself",
    find: "    (a # b /\\ a.key = b.key) =>\n      /\\ HasNoOverlappingStreams(a, b)",
    replace: "    (a.key = b.key) =>\n      /\\ HasNoOverlappingStreams(a, b)",
    rules: MERGING,
  },
  {
    name: "two selections written alike are one field",
    find: "THEN {[key |-> ResponseKey(selection), selection |-> selection, parent |-> parent, at |-> here]}",
    replace: 'THEN {[key |-> ResponseKey(selection), selection |-> selection, parent |-> parent, at |-> ""]}',
    rules: MERGING,
  },
  {
    name: "a streamed field reached through two spreads of its fragment is two fields",
    find: "visited \\cup {selection.name}, ToString(FragmentIndex(D, selection.name)))",
    replace: "visited \\cup {selection.name}, here)",
    rules: MERGING,
  },
  {
    name: "with the proposal, Field Selection Merging is still September 2026's",
    find: '  ELSE CASE rule = "FieldSelectionMerging" -> FieldSelectionMergingWithStreams(S, D)\n         [] rule = "DeferAndStreamDirectivesAreUsedOnValidRootField" ->',
    replace: '  ELSE CASE rule = "DeferAndStreamDirectivesAreUsedOnValidRootField" ->',
    rules: MERGING,
  },

  // Defer And Stream Directives Are Used On Valid Root Field
  {
    name: "only a subscription's root is checked, not a mutation's",
    find: 'D[j].operation \\in {"subscription", "mutation"}',
    replace: 'D[j].operation \\in {"subscription"}',
    rules: ROOT,
  },
  {
    name: "a query's root is checked too",
    find: 'D[j].operation \\in {"subscription", "mutation"}',
    replace: 'D[j].operation \\in {"query", "subscription", "mutation"}',
    rules: ROOT,
  },
  {
    name: "@defer is forbidden on every root selection, and @stream on none",
    find: 'forbidden == IF selection.kind = "field" THEN "stream" ELSE "defer"',
    replace: 'forbidden == "defer"',
    rules: ROOT,
  },
  {
    name: "a visited spread's @defer isn't looked at (graphql-spec#1110 at 045e193, graphql-js 17.1)",
    find: 'ELSE IF selection.kind = "inlineFragment" THEN ForbidDeferStreamFrom(D, selection.selectionSet, 1, checked)\n          ELSE IF selection.name \\in checked.visited THEN checked',
    replace:
      'ELSE IF selection.kind = "inlineFragment" THEN ForbidDeferStreamFrom(D, selection.selectionSet, 1, checked)\n          ELSE IF selection.name \\in checked.visited THEN acc',
    rules: ROOT,
  },
  {
    name: "@defer on a spread of an undefined fragment isn't looked at (graphql-js 17.1)",
    find: "IF ~HasFragment(D, selection.name) THEN visited\n            ELSE ForbidDeferStreamFrom(",
    replace:
      "IF ~HasFragment(D, selection.name) THEN [acc EXCEPT !.visited = @ \\cup {selection.name}]\n            ELSE ForbidDeferStreamFrom(",
    rules: ROOT,
  },
  {
    name: "a root fragment spread's selections aren't searched",
    find: "            ELSE ForbidDeferStreamFrom(D, Fragment(D, selection.name).selectionSet, 1, visited)",
    replace: "            ELSE visited",
    rules: ROOT,
  },
  {
    name: "a root inline fragment's selections aren't searched",
    find: 'ELSE IF selection.kind = "inlineFragment" THEN ForbidDeferStreamFrom(D, selection.selectionSet, 1, checked)',
    replace: 'ELSE IF selection.kind = "inlineFragment" THEN checked',
    rules: ROOT,
  },
  {
    name: "a root field's selection set is searched too",
    find: '          IF selection.kind = "field" THEN checked\n          ELSE IF selection.kind = "inlineFragment" THEN ForbidDeferStreamFrom(',
    replace:
      '          IF selection.kind # "fragmentSpread" THEN ForbidDeferStreamFrom(D, selection.selectionSet, 1, checked)\n          ELSE IF selection.kind = "inlineFragment" THEN ForbidDeferStreamFrom(',
    rules: ROOT,
  },
  {
    name: "a disabled @defer or @stream is allowed at the root",
    find: "checked == IF Provides(selection, forbidden) THEN [acc EXCEPT !.found = @ \\cup {forbidden}] ELSE acc",
    replace:
      'checked == IF \\E d \\in DirectivesNamed(selection, {forbidden}) : ~IsBoolean(ArgumentNamed(d, "if"), "false")\n                   THEN [acc EXCEPT !.found = @ \\cup {forbidden}] ELSE acc',
    rules: ROOT,
  },

  // Defer And Stream Directives Are Used In Valid Operations
  {
    name: "the `if` must not be false, as the formal text has it: a disabled directive is forbidden, an enabled one allowed",
    find: 'DeferAndStreamDirectivesAreUsedInValidOperations(S, D) == UnconditionalDeferStream(D, "true")',
    replace: 'DeferAndStreamDirectivesAreUsedInValidOperations(S, D) == UnconditionalDeferStream(D, "false")',
    rules: OPERATIONS,
  },
  {
    name: "the formal text as written is read as the explanatory text has it",
    find: 'DeferAndStreamDirectivesAreUsedInValidOperationsAsWritten(S, D) == UnconditionalDeferStream(D, "false")',
    replace: 'DeferAndStreamDirectivesAreUsedInValidOperationsAsWritten(S, D) == UnconditionalDeferStream(D, "true")',
  },
  {
    name: "a directive with no `if` is allowed in a subscription",
    find: "  argumentValue # NoValue /\\ ~IsBoolean(argumentValue, unconditional)",
    replace: "  ~IsBoolean(argumentValue, unconditional)",
    rules: OPERATIONS,
  },
  {
    name: "a variable `if` doesn't disable the directive",
    find: "  argumentValue # NoValue /\\ ~IsBoolean(argumentValue, unconditional)",
    replace: '  argumentValue.kind = "boolean" /\\ ~IsBoolean(argumentValue, unconditional)',
    rules: OPERATIONS,
  },
  {
    name: "only false or a variable disables the directive, not null (graphql-js 17.1)",
    find: "  argumentValue # NoValue /\\ ~IsBoolean(argumentValue, unconditional)",
    replace: '  argumentValue.kind \\in {"boolean", "variable"} /\\ ~IsBoolean(argumentValue, unconditional)',
    rules: OPERATIONS,
  },
  {
    name: "mutations are checked as subscriptions are",
    find: 'ELSE IF D[o].kind = "operation" /\\ D[o].operation = "subscription"',
    replace: 'ELSE IF D[o].kind = "operation" /\\ D[o].operation \\in {"subscription", "mutation"}',
    rules: OPERATIONS,
  },
  {
    name: "queries are checked as subscriptions are",
    find: 'ELSE IF D[o].kind = "operation" /\\ D[o].operation = "subscription"',
    replace: 'ELSE IF D[o].kind = "operation" /\\ D[o].operation # "mutation"',
    rules: OPERATIONS,
  },
  {
    name: "only @skip(if: true) passes a selection over, not @skip(if: $v)",
    find: '  \\/ \\E d \\in DirectivesNamed(selection, {"skip"}) : ~IsBoolean(ArgumentNamed(d, "if"), "false")',
    replace: '  \\/ \\E d \\in DirectivesNamed(selection, {"skip"}) : IsBoolean(ArgumentNamed(d, "if"), "true")',
    rules: OPERATIONS,
  },
  {
    name: "only @include(if: false) passes a selection over, not @include(if: $v)",
    find: '  \\/ \\E d \\in DirectivesNamed(selection, {"include"}) : ~IsBoolean(ArgumentNamed(d, "if"), "true")',
    replace: '  \\/ \\E d \\in DirectivesNamed(selection, {"include"}) : IsBoolean(ArgumentNamed(d, "if"), "false")',
    rules: OPERATIONS,
  },
  {
    name: "any @skip passes a selection over, even @skip(if: false)",
    find: '  \\/ \\E d \\in DirectivesNamed(selection, {"skip"}) : ~IsBoolean(ArgumentNamed(d, "if"), "false")',
    replace: '  \\/ Provides(selection, "skip")',
    rules: OPERATIONS,
  },
  {
    name: "any @include passes a selection over, even @include(if: true)",
    find: '  \\/ \\E d \\in DirectivesNamed(selection, {"include"}) : ~IsBoolean(ArgumentNamed(d, "if"), "true")',
    replace: '  \\/ Provides(selection, "include")',
    rules: OPERATIONS,
  },
  {
    name: "@include with no `if` doesn't pass a selection over (graphql-js 17.1)",
    find: '  \\/ \\E d \\in DirectivesNamed(selection, {"include"}) : ~IsBoolean(ArgumentNamed(d, "if"), "true")',
    replace:
      '  \\/ \\E d \\in DirectivesNamed(selection, {"include"}) :\n       ArgumentNamed(d, "if") # NoValue /\\ ~IsBoolean(ArgumentNamed(d, "if"), "true")',
    rules: OPERATIONS,
  },
  {
    name: "a selection that is passed over still has its own @defer or @stream checked",
    find: '          IF MayBeSkipped(selection) THEN acc\n          ELSE IF selection.kind # "fragmentSpread"',
    replace: '          IF MayBeSkipped(selection) THEN checked\n          ELSE IF selection.kind # "fragmentSpread"',
    rules: OPERATIONS,
  },
  {
    name: "a fragment spread that is passed over counts as visited",
    find: '          IF MayBeSkipped(selection) THEN acc\n          ELSE IF selection.kind # "fragmentSpread"',
    replace:
      '          IF MayBeSkipped(selection)\n          THEN (IF selection.kind = "fragmentSpread" THEN [acc EXCEPT !.visited = @ \\cup {selection.name}] ELSE acc)\n          ELSE IF selection.kind # "fragmentSpread"',
    rules: OPERATIONS,
  },
  {
    name: "a visited spread's own @defer isn't checked in a subscription",
    find: "THEN ForbidUnconditionalDeferStreamFrom(D, selection.selectionSet, 1, checked, unconditional)\n          ELSE IF selection.name \\in checked.visited THEN checked",
    replace:
      "THEN ForbidUnconditionalDeferStreamFrom(D, selection.selectionSet, 1, checked, unconditional)\n          ELSE IF selection.name \\in checked.visited THEN acc",
    rules: OPERATIONS,
  },
  {
    name: "only @defer is checked in a subscription, not @stream",
    find: 'broken == {d.name : d \\in {x \\in DirectivesNamed(selection, {"defer", "stream"}) :',
    replace: 'broken == {d.name : d \\in {x \\in DirectivesNamed(selection, {"defer"}) :',
    rules: OPERATIONS,
  },
  {
    name: "fragments aren't followed in a subscription",
    find: "            ELSE ForbidUnconditionalDeferStreamFrom(D, Fragment(D, selection.name).selectionSet, 1, visited,\n                                                    unconditional)",
    replace: "            ELSE visited",
    rules: OPERATIONS,
  },

  // Defer And Stream Directive Labels Are Unique
  {
    name: "a @defer and a @stream may share a label",
    find: "i < j /\\ ValueOf(label(i)) = ValueOf(label(j))",
    replace: "i < j /\\ directives[i].name = directives[j].name /\\ ValueOf(label(i)) = ValueOf(label(j))",
    rules: LABELS,
  },
  {
    name: "a label may be a variable",
    find: '  IN {"@" \\o directives[i].name \\o "(label:)" : i \\in {j \\in labelled : label(j).kind = "variable"}}\n       \\cup (',
    replace: "  IN {}\n       \\cup (",
    rules: LABELS,
  },
  {
    name: "a null label is a label",
    find: 'label(i).kind \\notin {"none", "null"}}',
    replace: 'label(i).kind # "none"}',
    rules: LABELS,
  },
  {
    name: "directives without a label share one",
    find: 'label(i).kind \\notin {"none", "null"}}',
    replace: 'label(i).kind # "null"}',
    rules: LABELS,
  },
  {
    name: "two directives written alike are one directive",
    find: "i < j /\\ ValueOf(label(i)) = ValueOf(label(j))",
    replace: "directives[i] # directives[j] /\\ ValueOf(label(i)) = ValueOf(label(j))",
    rules: LABELS,
  },
  {
    name: "labels in fragment definitions aren't seen",
    find: '  ELSE (IF D[i].kind \\in {"operation", "fragment"}\n        THEN VariableDirectivesFrom(',
    replace: '  ELSE (IF D[i].kind = "operation"\n        THEN VariableDirectivesFrom(',
    rules: LABELS,
  },
  {
    name: "labels below a field or fragment aren't seen",
    find: "  ELSE set[i].directives \\o SelectionDirectivesFrom(set[i].selectionSet, 1) \\o SelectionDirectivesFrom(set, i + 1)",
    replace: "  ELSE set[i].directives \\o SelectionDirectivesFrom(set, i + 1)",
    rules: LABELS,
  },
  {
    name: "the label of a disabled directive doesn't count",
    find: 'directives[i].name \\in {"defer", "stream"} /\\ label(i).kind',
    replace:
      'directives[i].name \\in {"defer", "stream"} /\\ ~IsBoolean(ArgumentNamed(directives[i], "if"), "false")\n                       /\\ label(i).kind',
    rules: LABELS,
  },
  {
    name: "only @defer's labels are checked",
    find: 'directives[i].name \\in {"defer", "stream"} /\\ label(i).kind',
    replace: 'directives[i].name \\in {"defer"} /\\ label(i).kind',
    rules: LABELS,
  },
  {
    name: 'labels are compared by their text, so 1 and "1" are one label',
    find: "i < j /\\ ValueOf(label(i)) = ValueOf(label(j))",
    replace: "i < j /\\ label(i).value = label(j).value",
  },

  // Stream Directives Are Used On List Fields
  {
    name: "a Non-Null list isn't a list",
    find: "/\\ ~IsList(Nullable(FieldType(S, x.parent, x.selection.name)))}}",
    replace: "/\\ ~IsList(FieldType(S, x.parent, x.selection.name))}}",
    rules: LISTS,
  },
  {
    name: "any wrapped type is a list, String! too",
    find: "/\\ ~IsList(Nullable(FieldType(S, x.parent, x.selection.name)))}}",
    replace: "/\\ FieldType(S, x.parent, x.selection.name).wrappers = <<>>}}",
    rules: LISTS,
  },
  {
    name: "a list of lists can't be streamed",
    find: "/\\ ~IsList(Nullable(FieldType(S, x.parent, x.selection.name)))}}",
    replace:
      "/\\ LET type == Nullable(FieldType(S, x.parent, x.selection.name)) IN\n                 ~IsList(type) \\/ IsList(Nullable(OfType(type)))}}",
    rules: LISTS,
  },
  {
    name: "@stream on __typename isn't checked",
    find: '              /\\ Provides(x.selection, "stream")\n              /\\ HasField(S, x.parent, x.selection.name)',
    replace:
      '              /\\ Provides(x.selection, "stream")\n              /\\ x.selection.name \\notin IntrospectionFields\n              /\\ HasField(S, x.parent, x.selection.name)',
    rules: LISTS,
  },

  // §3.13: the two definitions
  {
    name: "@defer's `if` has no default value, so it is required",
    find: '("if" :> [type |-> MetaRef("Boolean", <<"nonNull">>), hasDefault |-> TRUE])\n              @@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),',
    replace:
      '("if" :> [type |-> MetaRef("Boolean", <<"nonNull">>), hasDefault |-> FALSE])\n              @@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),',
    rules: ["RequiredArguments"],
  },
  {
    name: "@defer's `if` is nullable",
    find: '("if" :> [type |-> MetaRef("Boolean", <<"nonNull">>), hasDefault |-> TRUE])\n              @@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),',
    replace:
      '("if" :> [type |-> MetaRef("Boolean", <<>>), hasDefault |-> TRUE])\n              @@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),',
    rules: ["ValuesOfCorrectType"],
  },
  {
    name: "@defer's label is required",
    find: '@@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),',
    replace: '@@ ("label" :> [type |-> MetaRef("String", <<"nonNull">>), hasDefault |-> FALSE]),',
    rules: ["RequiredArguments"],
  },
  {
    name: "@stream's initialCount has no default value, so it is required",
    find: '("initialCount" :> [type |-> MetaRef("Int", <<"nonNull">>), hasDefault |-> TRUE])',
    replace: '("initialCount" :> [type |-> MetaRef("Int", <<"nonNull">>), hasDefault |-> FALSE])',
    rules: ["RequiredArguments"],
  },
  {
    name: "@stream's initialCount is a Float",
    find: '("initialCount" :> [type |-> MetaRef("Int", <<"nonNull">>), hasDefault |-> TRUE])',
    replace: '("initialCount" :> [type |-> MetaRef("Float", <<"nonNull">>), hasDefault |-> TRUE])',
    rules: ["ValuesOfCorrectType"],
  },
  {
    name: "@defer may be used on a field",
    find: '[locations |-> {"FRAGMENT_SPREAD", "INLINE_FRAGMENT"},',
    replace: '[locations |-> {"FIELD", "FRAGMENT_SPREAD", "INLINE_FRAGMENT"},',
    rules: ["DirectivesAreInValidLocations"],
  },
  {
    name: "@stream may be used on a fragment",
    find: '[locations |-> {"FIELD"},\n   args |-> ("if" :> [type |-> MetaRef("Boolean"',
    replace: '[locations |-> {"FIELD", "FRAGMENT_SPREAD", "INLINE_FRAGMENT"},\n   args |-> ("if" :> [type |-> MetaRef("Boolean"',
    rules: ["DirectivesAreInValidLocations"],
  },
  {
    name: "@defer is repeatable",
    find: '@@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),\n   repeatable |-> FALSE]',
    replace: '@@ ("label" :> [type |-> MetaRef("String", <<>>), hasDefault |-> FALSE]),\n   repeatable |-> TRUE]',
    rules: ["DirectivesAreUniquePerLocation"],
  },
  {
    name: "a schema's own @defer and @stream replace the proposal's",
    find: 'directives |-> ("defer" :> DeferDirective) @@ ("stream" :> StreamDirective) @@ S.directives,',
    replace: 'directives |-> S.directives @@ ("defer" :> DeferDirective) @@ ("stream" :> StreamDirective),',
  },

  // The switch
  {
    name: "Field Selection Merging has the stream check without the proposal",
    find: "  IF IncrementalDelivery \\notin proposals THEN CheckRule(rule, S, D)\n  ELSE CASE",
    replace: "  IF FALSE THEN CheckRule(rule, S, D)\n  ELSE CASE",
    property: "IncrementalDeliveryIsSwitched",
  },
  {
    name: "a schema that defines a directive named stream switches the proposal on",
    find: "  IF IncrementalDelivery \\notin proposals THEN CheckRule(rule, S, D)\n  ELSE CASE",
    replace: '  IF IncrementalDelivery \\notin proposals /\\ ~IsDirectiveDefined(S, "stream") THEN CheckRule(rule, S, D)\n  ELSE CASE',
    property: "IncrementalDeliveryIsSwitched",
  },
  {
    name: "a @stream the schema defines in its own way needn't be on a list field",
    find: '              /\\ Provides(x.selection, "stream")\n              /\\ HasField(S, x.parent, x.selection.name)',
    replace:
      '              /\\ Provides(x.selection, "stream")\n              /\\ IsDirectiveDefined(S, "stream") /\\ S.directives["stream"] = StreamDirective\n              /\\ HasField(S, x.parent, x.selection.name)',
    property: "IncrementalDeliveryIsSwitched",
  },
  {
    name: "one rule asked without the proposal is asked with it (CheckWith)",
    find: "CheckWith(rule, S, D, proposals) == CheckRuleWith(rule, WithIntrospection(S), D, proposals)",
    replace: "CheckWith(rule, S, D, proposals) == CheckRuleWith(rule, WithIntrospection(S), D, {IncrementalDelivery})",
    property: "IncrementalDeliveryIsSwitched",
  },

  // The proposal only adds
  {
    name: "Stream Directives Are Used On List Fields looks at a field with any directive",
    find: '              /\\ Provides(x.selection, "stream")\n              /\\ HasField(S, x.parent, x.selection.name)',
    replace: "              /\\ x.selection.directives # <<>>\n              /\\ HasField(S, x.parent, x.selection.name)",
    property: "IncrementalDeliveryOnlyAdds",
  },
  {
    name: "two fields of one response name overlap, streamed or not",
    find: 'HasNoOverlappingStreams(a, b) == ~Provides(a.selection, "stream") /\\ ~Provides(b.selection, "stream")',
    replace: "HasNoOverlappingStreams(a, b) == FALSE",
    property: "IncrementalDeliveryOnlyAdds",
  },
].map((mutant) => ({ file, property: examples, ...mutant }));
