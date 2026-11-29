---- MODULE IntrospectionVectors ----
(***************************************************************************)
(* Hand-written vectors for Introspection.tla: the __schema result of one  *)
(* schema, checked field by field against §4.2, and how Mismatches judges  *)
(* a service's result. scripts/check.mjs checks this module, and the       *)
(* mutants in introspection.mutants.mjs each break one of its properties.  *)
(*                                                                         *)
(* The schema, in SDL:                                                     *)
(*                                                                         *)
(*   """The schema"""                                                      *)
(*   schema { query: Query mutation: M }                                   *)
(*   type Query {                                                          *)
(*     a: Int                                                              *)
(*     old: String @deprecated(reason: "gone")                             *)
(*     f(x: [Int!]!, y: Int @deprecated): Node                             *)
(*     g(r: Float = 1): Int                                                *)
(*   }                                                                     *)
(*   type M { a: Int }                                                     *)
(*   interface Node { id: ID! }                                            *)
(*   interface Sub implements Node { id: ID! }                             *)
(*   type A implements Node { id: ID! }                                    *)
(*   type B implements Sub & Node { id: ID! }                              *)
(*   union U = B | A                                                       *)
(*   enum E { X Y @deprecated }                                            *)
(*   input In @oneOf { p: Int q: String @deprecated }                      *)
(*   scalar Date @specifiedBy(url: "u")                                    *)
(*   directive @d(r: Int = 1, s: Int @deprecated) repeatable on FIELD | QUERY *)
(***************************************************************************)
EXTENDS Introspection

-----------------------------------------------------------------------------
(* Building schema data *)

T(name, wrappers) == Ref(name, wrappers)
IntV(text) == Value("int", text, <<>>, <<>>)

IV(name, type) ==
  [name |-> name, description |-> <<>>, type |-> type, default |-> <<>>, deprecated |-> <<>>]
IVD(name, type, default) == [IV(name, type) EXCEPT !.default = <<default>>]
Deprecated(x, reason) == [x EXCEPT !.deprecated = <<reason>>]
Fd(name, args, type) ==
  [name |-> name, description |-> <<>>, args |-> args, type |-> type, deprecated |-> <<>>]
Ty(kind, name, fields, interfaces) ==
  TypeDef(kind, name, <<>>, fields, interfaces, <<>>, <<>>, <<>>, FALSE, <<>>, {})
Id == <<Fd("id", <<>>, T("ID", <<"nonNull">>))>>

Doc == <<
  Ty("OBJECT", "Query", <<
    Fd("a", <<>>, T("Int", <<>>)),
    Deprecated(Fd("old", <<>>, T("String", <<>>)), "gone"),
    Fd("f", <<IV("x", T("Int", <<"nonNull", "list", "nonNull">>)),
              Deprecated(IV("y", T("Int", <<>>)), "No longer supported")>>,
        T("Node", <<>>)),
    Fd("g", <<IVD("r", T("Float", <<>>), IntV("1"))>>, T("Int", <<>>))>>, <<>>),
  Ty("OBJECT", "M", <<Fd("a", <<>>, T("Int", <<>>))>>, <<>>),
  Ty("INTERFACE", "Node", Id, <<>>),
  Ty("INTERFACE", "Sub", Id, <<"Node">>),
  Ty("OBJECT", "A", Id, <<"Node">>),
  Ty("OBJECT", "B", Id, <<"Sub", "Node">>),
  [Ty("UNION", "U", <<>>, <<>>) EXCEPT !.members = <<"B", "A">>],
  [Ty("ENUM", "E", <<>>, <<>>) EXCEPT !.values =
     <<[name |-> "X", description |-> <<>>, deprecated |-> <<>>],
       [name |-> "Y", description |-> <<>>, deprecated |-> <<"No longer supported">>]>>],
  [Ty("INPUT_OBJECT", "In", <<>>, <<>>) EXCEPT
     !.inputFields = <<IV("p", T("Int", <<>>)),
                       Deprecated(IV("q", T("String", <<>>)), "No longer supported")>>,
     !.oneOf = TRUE],
  [Ty("SCALAR", "Date", <<>>, <<>>) EXCEPT !.specifiedBy = <<"u">>]
>>

S == [description |-> <<"The schema">>, types |-> Doc,
      directives |-> <<[name |-> "d", description |-> <<>>,
                        args |-> <<IVD("r", T("Int", <<>>), IntV("1")),
                                   Deprecated(IV("s", T("Int", <<>>)), "No longer supported")>>,
                        repeatable |-> TRUE, locations |-> <<"FIELD", "QUERY">>,
                        deprecated |-> <<>>, directives |-> {}]>>,
      schemaDef |-> TRUE,
      operations |-> <<[operation |-> "query", type |-> "Query"],
                       [operation |-> "mutation", type |-> "M"]>>]

B == SpecBuiltins
\* A schema with nothing to deprecate, no custom scalar and no OneOf input.
Plain == [S EXCEPT !.types = <<Ty("OBJECT", "Query", <<Fd("a", <<>>, T("Int", <<>>))>>, <<>>)>>,
                   !.directives = <<>>]
FS == Full(S, B)

Result(inc) == SchemaResult(S, B, inc)
TypeOf(inc, name) == ByName(Result(inc).types, Some(name))
FieldOf(inc, type, name) == ByName(TypeOf(inc, type).fields[1], name)
Names(seq) == [i \in DOMAIN seq |-> seq[i].name]
Ref1(kind, name) == [kind |-> kind, name |-> Some(name)]
NonNull == [kind |-> "NON_NULL", name |-> None]
List == [kind |-> "LIST", name |-> None]
\* A named type as an ofType chain of one.
NamedChain(kind, name) == <<Ref1(kind, name)>>

VARIABLE done
Init == done = FALSE
Next == UNCHANGED done

-----------------------------------------------------------------------------
(* __Schema *)

\* "types must return the set of all named types contained within this
\* schema", with "all referenced built-in scalars" and no others.
TypesAreTheNamedTypes == ~done =>
  /\ IsValidSchema(S)
  /\ TypeNames(S, B) = Range(NamesOf(Doc)) \cup IntrospectionTypeNames
                       \cup {"Int", "Float", "String", "ID", "Boolean"}
  \* Without g, nothing refers to Float.
  /\ LET S2 == [S EXCEPT !.types[1].fields = SubSeq(@, 1, 3)] IN
     "Float" \notin TypeNames(S2, B) /\ "Boolean" \in TypeNames(S2, B)
  /\ Len(Result(FALSE).types) = Cardinality(TypeNames(S, B))

RootsAreReported == ~done =>
  /\ Result(FALSE).queryType = Some(NamedChain("OBJECT", "Query"))
  /\ Result(FALSE).mutationType = Some(NamedChain("OBJECT", "M"))
  /\ Result(FALSE).subscriptionType = None
  /\ Result(FALSE).description = <<"The schema">>
  \* Without a schema definition, M isn't a root: the default names apply.
  /\ SchemaResult([S EXCEPT !.schemaDef = FALSE], B, FALSE).mutationType = None

-----------------------------------------------------------------------------
(* __Type *)

\* "ofType ... Type modifiers are used to modify the type presented in the
\* field ofType": [Int!]! is NON_NULL of LIST of NON_NULL of Int.
TypeRefsAreOfTypeChains == ~done =>
  /\ ByName(FieldOf(FALSE, "Query", "f").args, "x").type
       = <<NonNull, List, NonNull, Ref1("SCALAR", "Int")>>
  /\ FieldOf(FALSE, "Query", "f").type = <<Ref1("INTERFACE", "Node")>>
  /\ ByName(TypeOf(FALSE, "__Type").fields[1], "fields").type
       = <<List, NonNull, Ref1("OBJECT", "__Field")>>

\* Each kind has its own fields; "All other fields must return null."
FieldsFollowTheKind == ~done =>
  /\ LET q == TypeOf(FALSE, "Query") IN
     /\ q.kind = "OBJECT" /\ q.interfaces = Some(<<>>)
     /\ q.possibleTypes = None /\ q.enumValues = None /\ q.inputFields = None
     /\ q.isOneOf = None /\ q.specifiedByURL = None
  /\ TypeOf(FALSE, "B").interfaces = Some(<<NamedChain("INTERFACE", "Sub"), NamedChain("INTERFACE", "Node")>>)
  /\ TypeOf(FALSE, "Sub").interfaces = Some(<<NamedChain("INTERFACE", "Node")>>)
  \* An interface's possibleTypes are the objects that implement it, not
  \* the interfaces.
  /\ Range(TypeOf(FALSE, "Node").possibleTypes[1]) = {NamedChain("OBJECT", "A"), NamedChain("OBJECT", "B")}
  /\ Range(TypeOf(FALSE, "Sub").possibleTypes[1]) = {NamedChain("OBJECT", "B")}
  /\ TypeOf(FALSE, "U").possibleTypes = Some(<<NamedChain("OBJECT", "B"), NamedChain("OBJECT", "A")>>)
  /\ TypeOf(FALSE, "U").fields = None /\ TypeOf(FALSE, "U").interfaces = None
  /\ TypeOf(FALSE, "In").isOneOf = Some(TRUE)
  /\ TypeOf(FALSE, "In").fields = None
  /\ TypeOf(FALSE, "Date").specifiedByURL = Some("u")
  /\ TypeOf(FALSE, "Int").specifiedByURL = None
  /\ TypeOf(FALSE, "Date").isOneOf = None
  /\ TypeOf(FALSE, "E").enumValues # None /\ TypeOf(FALSE, "E").possibleTypes = None

\* fields, args, enumValues and inputFields accept includeDeprecated, which
\* "defaults to false. If true, deprecated ... are also returned."
DeprecatedAreFiltered == ~done =>
  /\ Names(TypeOf(FALSE, "Query").fields[1]) = <<"a", "f", "g">>
  /\ Names(TypeOf(TRUE, "Query").fields[1]) = <<"a", "old", "f", "g">>
  /\ FieldOf(TRUE, "Query", "old").isDeprecated
  /\ FieldOf(TRUE, "Query", "old").deprecationReason = <<"gone">>
  /\ ~FieldOf(TRUE, "Query", "a").isDeprecated
  /\ FieldOf(TRUE, "Query", "a").deprecationReason = None
  /\ Names(FieldOf(FALSE, "Query", "f").args) = <<"x">>
  /\ Names(FieldOf(TRUE, "Query", "f").args) = <<"x", "y">>
  /\ Names(TypeOf(FALSE, "E").enumValues[1]) = <<"X">>
  /\ Names(TypeOf(TRUE, "E").enumValues[1]) = <<"X", "Y">>
  /\ Names(TypeOf(FALSE, "In").inputFields[1]) = <<"p">>
  /\ Names(TypeOf(TRUE, "In").inputFields[1]) = <<"p", "q">>
  /\ Names(ByName(Result(FALSE).directives, "d").args) = <<"r">>
  /\ Names(ByName(Result(TRUE).directives, "d").args) = <<"r", "s">>

\* §4.2's __type(name:): the named type's entry in types, or null for a name
\* no type in the schema has.
TypeLookupFindsTheNamedType == ~done =>
  /\ \A inc \in BOOLEAN : \A n \in {"Query", "E", "In", "Node", "Float", "__TypeKind"} :
       TypeByName(S, B, inc, n) = Some(ByName(Result(inc).types, Some(n)))
  /\ TypeByName(S, B, FALSE, "Nope") = None
  \* Without g, nothing refers to Float, so the schema has no Float.
  /\ TypeByName([S EXCEPT !.types[1].fields = SubSeq(@, 1, 3)], B, FALSE, "Float") = None
  /\ TypeByNameMatches(S, B, TRUE, "E", TypeByName(S, B, TRUE, "E"))
  /\ ~TypeByNameMatches(S, B, TRUE, "E", TypeByName(S, B, FALSE, "E"))
  /\ ~TypeByNameMatches(S, B, TRUE, "Nope", TypeByName(S, B, TRUE, "E"))
  /\ ~TypeByNameMatches(S, B, TRUE, "E", None)

-----------------------------------------------------------------------------
(* §4.2's introspection schema and §3.13's built-in directives *)

BuiltinsFollowTheSpec == ~done =>
  /\ Names(Result(FALSE).directives) = <<"d", "skip", "include", "deprecated", "specifiedBy", "oneOf">>
  /\ LET d == ByName(Result(FALSE).directives, "d") IN
     d.isRepeatable /\ d.locations = <<"FIELD", "QUERY">>
  /\ LET reason == ByName(Result(FALSE).directives, "deprecated").args[1] IN
     /\ reason.type = <<NonNull, Ref1("SCALAR", "String")>>
     /\ reason.defaultValue = Some(Value("string", "No longer supported", <<>>, <<>>))
  \* "includeDeprecated: Boolean! = false" on every list that filters.
  /\ \A t \in {"__Type", "__Field", "__Directive", "__Schema"} :
       \A f \in Range(TypeOf(FALSE, t).fields[1]) :
         f.name \in {"fields", "enumValues", "inputFields", "args", "directives"} =>
           /\ Names(f.args) = <<"includeDeprecated">>
           /\ f.args[1].type = <<NonNull, Ref1("SCALAR", "Boolean")>>
  /\ "DIRECTIVE_DEFINITION" \in Range(Names(TypeOf(FALSE, "__DirectiveLocation").enumValues[1]))
  /\ Len(TypeOf(FALSE, "__DirectiveLocation").enumValues[1]) = 20
  /\ Names(TypeOf(FALSE, "__Type").fields[1])
       = <<"kind", "name", "description", "specifiedByURL", "fields", "interfaces",
           "possibleTypes", "enumValues", "inputFields", "ofType", "isOneOf">>
  \* __typename is a meta-field, not a field of any type.
  /\ \A t \in Range(Result(TRUE).types) :
       t.fields # None => "__typename" \notin Range(Names(t.fields[1]))
  \* §3.13: @skip and @include are SHOULDs, and @specifiedBy and @oneOf
  \* SHOULDs for a schema with a custom scalar or a OneOf input object.
  /\ RecommendedDirectiveNames(S) = {"skip", "include", "specifiedBy", "oneOf"}
  /\ RecommendedDirectiveNames(Plain) = {"skip", "include"}

-----------------------------------------------------------------------------
(* Comparing a service's result *)

\* A service's result: the expected one, edited.
Actual(e) ==
  [description |-> e.description, queryType |-> e.queryType,
   mutationType |-> e.mutationType, subscriptionType |-> e.subscriptionType,
   types |-> e.types, directives |-> e.directives,
   builtinTypeNames |-> {n \in TypeNames(S, B) : IsBuiltinTypeName(n)},
   builtinDirectiveNames |-> BuiltinDirectiveNames(B)]
EditType(e, name, Edit(_)) ==
  [e EXCEPT !.types = [i \in DOMAIN @ |-> IF @[i].name = Some(name) THEN Edit(@[i]) ELSE @[i]]]
Reverse(seq) == [i \in DOMAIN seq |-> seq[Len(seq) + 1 - i]]
\* g is the third field when deprecated ones are excluded.
WithG(e, default) ==
  EditType(e, "Query", LAMBDA t :
    [t EXCEPT !.fields[1][3].args[1].defaultValue = <<default>>])
Judge(e) == Mismatches(S, B, FALSE, TRUE, Actual(e))
\* A service's result e, without one of the built-in directives.
Leaving(e, name) ==
  [Actual(e) EXCEPT !.directives = Without(@, {name}, 1, <<>>),
                    !.builtinDirectiveNames = @ \ {name}]
JudgeWithout(name) == Mismatches(S, B, FALSE, TRUE, Leaving(Result(FALSE), name))

ResultsAreJudged == ~done =>
  /\ Judge(Result(FALSE)) = {}
  /\ Mismatches(S, B, TRUE, TRUE, Actual(Result(TRUE))) = {}
  \* The wrong includeDeprecated
  /\ Mismatches(S, B, FALSE, TRUE, Actual(Result(TRUE))) # {}
  \* Fields are in source order; an interface's possibleTypes in any.
  /\ Judge(EditType(Result(FALSE), "Query", LAMBDA t : [t EXCEPT !.fields[1] = Reverse(@)]))
       = {"type Query"}
  /\ Judge(EditType(Result(FALSE), "Node", LAMBDA t : [t EXCEPT !.possibleTypes[1] = Reverse(@)])) = {}
  /\ Judge(EditType(Result(FALSE), "U", LAMBDA t : [t EXCEPT !.possibleTypes[1] = Reverse(@)]))
       = {"type U"}
  \* Default values match when they coerce to the same value: 1 and 1.0
  \* for a Float, but not "1".
  /\ Judge(WithG(Result(FALSE), Value("float", "1", <<>>, <<>>))) = {}
  /\ Judge(WithG(Result(FALSE), Value("string", "1", <<>>, <<>>))) = {"type Query"}
  \* Built-in descriptions are unspecified, and so is the description of a
  \* definition the document doesn't describe. One the document gives must
  \* be returned as it is.
  /\ Judge(EditType(Result(FALSE), "__Type", LAMBDA t : [t EXCEPT !.description = <<"x">>])) = {}
  /\ Judge(EditType(Result(FALSE), "Query", LAMBDA t : [t EXCEPT !.description = <<"x">>])) = {}
  /\ Judge(EditType(Result(FALSE), "Query", LAMBDA t : [t EXCEPT !.description = <<"">>])) = {}
  /\ Judge([Result(FALSE) EXCEPT !.description = <<"x">>]) = {"description"}
  /\ Judge([Result(FALSE) EXCEPT !.description = None]) = {"description"}
  \* Directive locations are a set.
  /\ Judge([Result(FALSE) EXCEPT !.directives[1].locations = Reverse(@)]) = {}
  /\ Judge([Result(FALSE) EXCEPT !.directives[1].isRepeatable = FALSE]) = {"directive d"}
  /\ Judge([Result(FALSE) EXCEPT !.mutationType = None]) = {"mutationType"}
  /\ "type names" \in Judge([Result(FALSE) EXCEPT !.types = Tail(@)])
  \* A built-in type's lists have no source order.
  /\ Judge(EditType(Result(FALSE), "__TypeKind", LAMBDA t : [t EXCEPT !.enumValues[1] = Reverse(@)])) = {}
  /\ Judge(EditType(Result(FALSE), "__Type", LAMBDA t : [t EXCEPT !.fields[1] = Reverse(@)])) = {}
  /\ Judge(EditType(Result(FALSE), "__TypeKind", LAMBDA t : [t EXCEPT !.enumValues[1] = Tail(@)])) = {"type __TypeKind"}
  \* A service may leave out a built-in directive, but not @deprecated when
  \* the schema deprecates something.
  /\ JudgeWithout("skip") = {}
  /\ JudgeWithout("deprecated") = {"required directives"}

-----------------------------------------------------------------------------
(* §3.13: "all provided directives, including any built-in directive, must *)
(* be included in the set of returned directives"                         *)

NoURL(e) == EditType(e, "Date", LAMBDA t : [t EXCEPT !.specifiedByURL = None])
NotOneOf(e) == EditType(e, "In", LAMBDA t : [t EXCEPT !.isOneOf = Some(FALSE)])

ProvidedDirectivesAreRequired == ~done =>
  \* Date's specifiedByURL shows @specifiedBy is provided, and In's isOneOf
  \* that @oneOf is.
  /\ RequiredDirectiveNames(S, Actual(Result(FALSE))) = {"deprecated", "specifiedBy", "oneOf"}
  /\ RequiredDirectiveNames(S, Actual(NoURL(NotOneOf(Result(FALSE))))) = {"deprecated"}
  /\ RequiredDirectiveNames(Plain, Actual(SchemaResult(Plain, B, FALSE))) = {}
  \* So leaving either out of directives breaks a MUST, and only that: the
  \* URL and isOneOf the result shows are still compared with the
  \* document's.
  /\ JudgeWithout("specifiedBy") = {"required directives"}
  /\ JudgeWithout("oneOf") = {"required directives"}
  /\ Mismatches(S, B, FALSE, TRUE,
       Leaving(EditType(Result(FALSE), "Date", LAMBDA t : [t EXCEPT !.specifiedByURL = Some("v")]), "specifiedBy"))
     = {"required directives", "type Date"}
  \* A service that provides neither needn't: Date has no URL, and In isn't
  \* OneOf. That leaves only §3.13's SHOULDs.
  /\ Mismatches(S, B, FALSE, TRUE, Leaving(NoURL(Result(FALSE)), "specifiedBy")) = {}
  /\ Mismatches(S, B, FALSE, TRUE, Leaving(NotOneOf(Result(FALSE)), "oneOf")) = {}
  \* One that provides them must represent them.
  /\ Judge(NoURL(Result(FALSE))) = {"type Date"}
  /\ Judge(NotOneOf(Result(FALSE))) = {"type In"}

-----------------------------------------------------------------------------
(* §4.2.2 List and Non-Null: "All other fields must return null."         *)

NullWrapper(kind) ==
  [kind |-> kind, name |-> None, description |-> None, specifiedByURL |-> None,
   isOneOf |-> None, fields |-> None, interfaces |-> None, possibleTypes |-> None,
   enumValues |-> None, inputFields |-> None]

WrappersHaveOnlyKindAndOfType == ~done =>
  /\ WrapperMatches(NullWrapper("LIST"))
  /\ WrapperMatches(NullWrapper("NON_NULL"))
  /\ ~WrapperMatches(NullWrapper("OBJECT"))
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.name = Some("Int")])
  /\ ~WrapperMatches([NullWrapper("NON_NULL") EXCEPT !.description = Some("x")])
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.specifiedByURL = Some("u")])
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.isOneOf = Some(FALSE)])
  /\ ~WrapperMatches([NullWrapper("NON_NULL") EXCEPT !.fields = Some(<<>>)])
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.interfaces = Some(<<>>)])
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.possibleTypes = Some(<<>>)])
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.enumValues = Some(<<>>)])
  /\ ~WrapperMatches([NullWrapper("LIST") EXCEPT !.inputFields = Some(<<>>)])

\* The answer the wrapper types are read from: __type(name: "__Schema")'s
\* fields, each with its type as a ref.
SchemaFieldsOf(B0) ==
  LET fs == TypeNamed(B0, "__Schema").fields IN
  [i \in DOMAIN fs |-> [name |-> fs[i].name, type |-> RefResult(B0, fs[i].type)]]

\* A type's fields as the answer has them, with includeDeprecated inc.
FieldsOfType(inc, name) ==
  LET fs == TypeOf(inc, name).fields[1] IN
  [i \in DOMAIN fs |-> [name |-> fs[i].name, type |-> fs[i].type]]

SchemaFieldsAreAnswered == ~done =>
  /\ SchemaFieldsMatch(B, SchemaFieldsOf(B))
  /\ SchemaFieldsMatch(Sep2025Builtins, SchemaFieldsOf(Sep2025Builtins))
  /\ SchemaFieldsMatch(Oct2021Builtins, SchemaFieldsOf(Oct2021Builtins))
  /\ SchemaFieldsMatch(B, Reverse(SchemaFieldsOf(B)))
  \* A field of the service's own is allowed.
  /\ SchemaFieldsMatch(B, Append(SchemaFieldsOf(B), [name |-> "extra", type |-> NamedChain("SCALAR", "Int")]))
  \* An empty or partial answer, a duplicate, or a lost wrapper is not.
  /\ ~SchemaFieldsMatch(B, <<>>)
  /\ ~SchemaFieldsMatch(B, Tail(SchemaFieldsOf(B)))
  /\ ~SchemaFieldsMatch(B, Append(SchemaFieldsOf(B), SchemaFieldsOf(B)[2]))
  /\ ~SchemaFieldsMatch(B, [SchemaFieldsOf(B) EXCEPT ![2].type = NamedChain("OBJECT", "__Type")])
  \* The same for a type of the document's: the fields it returns by
  \* default, each once with its type. Query's deprecated field old may be
  \* there or not.
  /\ TypeFieldsMatch(FS, "Query", FieldsOfType(FALSE, "Query"))
  /\ TypeFieldsMatch(FS, "Query", FieldsOfType(TRUE, "Query"))
  /\ ~TypeFieldsMatch(FS, "Query", Tail(FieldsOfType(FALSE, "Query")))
  /\ ~TypeFieldsMatch(FS, "Query", [FieldsOfType(FALSE, "Query") EXCEPT ![1].type = NamedChain("SCALAR", "Float")])

-----------------------------------------------------------------------------
(* §3.13: "all provided directives, including any built-in directive, must *)
(* be included in the set of returned directives", where a request shows  *)
(* @skip or @include is provided                                          *)

HonouredDirectivesAreReturned == ~done =>
  /\ HonoredDirectivesMatch({"skip"}, {"skip", "include", "deprecated"})
  /\ HonoredDirectivesMatch({"skip", "include"}, {"skip", "include"})
  \* A service that doesn't honour a directive needn't return it.
  /\ HonoredDirectivesMatch({}, {})
  /\ HonoredDirectivesMatch({"include"}, {"include"})
  /\ ~HonoredDirectivesMatch({"skip"}, {"include"})
  /\ ~HonoredDirectivesMatch({"skip", "include"}, {"skip"})
  \* Only built-in directives are judged this way.
  /\ HonoredDirectiveNames({"skip", "label"}) = {"skip"}

-----------------------------------------------------------------------------
(* The September 2025 edition *)

B25 == Sep2025Builtins
\* S has nothing September 2025 can't express: no directive definition has
\* a directive applied.
R25(inc) == SchemaResult(S, B25, inc)
TypeOf25(name) == ByName(R25(FALSE).types, Some(name))
\* A result as `actual`, for schema S0 and built-ins B0.
ActualOf(S0, B0, e) ==
  [description |-> e.description, queryType |-> e.queryType,
   mutationType |-> e.mutationType, subscriptionType |-> e.subscriptionType,
   types |-> e.types, directives |-> e.directives,
   builtinTypeNames |-> {n \in TypeNames(S0, B0) : IsBuiltinTypeName(n)},
   builtinDirectiveNames |-> BuiltinDirectiveNames(B0)]
NNBoolean == <<NonNull, Ref1("SCALAR", "Boolean")>>

\* September 2025's §4.2 and §3.13.
Sep2025BuiltinsFollowTheEdition == ~done =>
  /\ Names(R25(FALSE).directives) = <<"d", "skip", "include", "deprecated", "specifiedBy", "oneOf">>
  /\ LET dep == ByName(R25(FALSE).directives, "deprecated") IN
     /\ Range(dep.locations) = {"FIELD_DEFINITION", "ARGUMENT_DEFINITION", "INPUT_FIELD_DEFINITION", "ENUM_VALUE"}
     /\ Len(dep.locations) = 4
     /\ dep.args[1].type = <<NonNull, Ref1("SCALAR", "String")>>
     /\ dep.args[1].defaultValue = Some(Value("string", "No longer supported", <<>>, <<>>))
  /\ Len(TypeOf25("__DirectiveLocation").enumValues[1]) = 19
  /\ "DIRECTIVE_DEFINITION" \notin Range(Names(TypeOf25("__DirectiveLocation").enumValues[1]))
  /\ "isOneOf" \in Range(Names(TypeOf25("__Type").fields[1]))
  /\ Names(TypeOf25("__InputValue").fields[1])
       = <<"name", "description", "type", "defaultValue", "isDeprecated", "deprecationReason">>
  /\ Names(TypeOf25("__Directive").fields[1]) = <<"name", "description", "isRepeatable", "locations", "args">>
  \* "includeDeprecated: Boolean! = false" on __Type.fields, enumValues and
  \* inputFields, __Field.args and __Directive.args, and not on
  \* __Schema.directives.
  /\ \A t \in {"__Type", "__Field", "__Directive", "__Schema"} :
       \A f \in Range(TypeOf25(t).fields[1]) :
         IF \/ t = "__Type" /\ f.name \in {"fields", "enumValues", "inputFields"}
            \/ t \in {"__Field", "__Directive"} /\ f.name = "args"
         THEN /\ Names(f.args) = <<"includeDeprecated">>
              /\ f.args[1].type = NNBoolean
         ELSE f.args = <<>>

\* What the kit's September 2025 profile relies on.
Sep2025ProfileIsSound == ~done =>
  /\ IsSep2025Schema(S)
  \* A deprecated directive, or any directive applied to a directive
  \* definition, puts a schema out of reach.
  /\ ~IsSep2025Schema([S EXCEPT !.directives[1].deprecated = <<"x">>])
  /\ ~IsSep2025Schema([S EXCEPT !.directives[1].directives = {"d"}])
  \* But not @deprecated on one of its arguments (d's s), which September
  \* 2025's ArgumentsDefinition allows.
  /\ IsSep2025Schema([S EXCEPT !.directives[1].directives = {"deprecated"}])
  /\ ~IsSep2025Schema([S EXCEPT !.directives[1].directives = {"deprecated"},
                                !.directives[1].args[2].deprecated = <<>>])
  \* So does a directive that names the location DIRECTIVE_DEFINITION.
  /\ ~IsSep2025Schema([S EXCEPT !.directives[1].locations = Append(@, "DIRECTIVE_DEFINITION")])
  \* For such a schema the fields only September 2026 has are fixed, and
  \* the document's types are September 2026's, so a query that doesn't
  \* select them loses nothing.
  /\ \A inc \in BOOLEAN :
       LET r == R25(inc) IN
       /\ \A d \in Range(r.directives) : ~d.isDeprecated /\ d.deprecationReason = None
       /\ \A t \in Range(Result(inc).types) :
            ~IsBuiltinTypeName(t.name[1]) => ByName(r.types, t.name) = t
  \* A September 2025 result matches September 2025's definitions, and
  \* not September 2026's or October 2021's.
  /\ Mismatches(S, B25, FALSE, TRUE, ActualOf(S, B25, R25(FALSE))) = {}
  /\ Mismatches(S, B25, TRUE, TRUE, ActualOf(S, B25, R25(TRUE))) = {}
  /\ Mismatches(S, B, FALSE, TRUE, ActualOf(S, B25, R25(FALSE))) # {}

-----------------------------------------------------------------------------
(* The October 2021 edition *)

B21 == Oct2021Builtins
\* S without what October 2021 can't express: the deprecated argument y,
\* input field q and directive argument s, and In's @oneOf.
S21 == [S EXCEPT !.types[1].fields[3].args[2].deprecated = <<>>,
                 !.types[9].inputFields[2].deprecated = <<>>,
                 !.types[9].oneOf = FALSE,
                 !.directives[1].args[2].deprecated = <<>>]
R21(inc) == SchemaResult(S21, B21, inc)
TypeOf21(name) == ByName(R21(FALSE).types, Some(name))
Actual21(e) ==
  [description |-> e.description, queryType |-> e.queryType,
   mutationType |-> e.mutationType, subscriptionType |-> e.subscriptionType,
   types |-> e.types, directives |-> e.directives,
   builtinTypeNames |-> {n \in TypeNames(S21, B21) : IsBuiltinTypeName(n)},
   builtinDirectiveNames |-> BuiltinDirectiveNames(B21)]
InputValuesOf(t) ==
  (IF t.inputFields = None THEN {} ELSE Range(t.inputFields[1]))
  \cup (IF t.fields = None THEN {} ELSE UNION {Range(f.args) : f \in Range(t.fields[1])})

\* October 2021's §4.2 and §3.13.
Oct2021BuiltinsFollowTheEdition == ~done =>
  /\ Names(R21(FALSE).directives) = <<"d", "skip", "include", "deprecated", "specifiedBy">>
  /\ LET dep == ByName(R21(FALSE).directives, "deprecated") IN
     /\ Range(dep.locations) = {"FIELD_DEFINITION", "ENUM_VALUE"}
     /\ dep.args[1].type = <<Ref1("SCALAR", "String")>>
     /\ dep.args[1].defaultValue = Some(Value("string", "No longer supported", <<>>, <<>>))
  /\ Len(TypeOf21("__DirectiveLocation").enumValues[1]) = 19
  /\ "DIRECTIVE_DEFINITION" \notin Range(Names(TypeOf21("__DirectiveLocation").enumValues[1]))
  /\ Names(TypeOf21("__Type").fields[1])
       = <<"kind", "name", "description", "fields", "interfaces", "possibleTypes",
           "enumValues", "inputFields", "ofType", "specifiedByURL">>
  /\ Names(TypeOf21("__InputValue").fields[1]) = <<"name", "description", "type", "defaultValue">>
  /\ Names(TypeOf21("__Directive").fields[1]) = <<"name", "description", "locations", "args", "isRepeatable">>
  \* "includeDeprecated: Boolean = false" on __Type.fields and enumValues,
  \* and no argument anywhere else.
  /\ \A t \in {"__Type", "__Field", "__Directive", "__Schema"} :
       \A f \in Range(TypeOf21(t).fields[1]) :
         IF t = "__Type" /\ f.name \in {"fields", "enumValues"}
         THEN /\ Names(f.args) = <<"includeDeprecated">>
              /\ f.args[1].type = <<Ref1("SCALAR", "Boolean")>>
         ELSE f.args = <<>>

\* What the kit's October 2021 profile relies on.
Oct2021ProfileIsSound == ~done =>
  /\ IsValidSchema(S21)
  /\ IsOct2021Schema(S21)
  \* Each feature introduced after October 2021 on its own puts a schema
  \* out of reach.
  /\ ~IsOct2021Schema([S21 EXCEPT !.types[9].oneOf = TRUE])
  /\ ~IsOct2021Schema([S21 EXCEPT !.types[9].inputFields[2].deprecated = <<"x">>])
  /\ ~IsOct2021Schema([S21 EXCEPT !.types[1].fields[3].args[2].deprecated = <<"x">>])
  /\ ~IsOct2021Schema([S21 EXCEPT !.directives[1].args[2].deprecated = <<"x">>])
  /\ ~IsOct2021Schema([S21 EXCEPT !.directives[1].deprecated = <<"x">>])
  \* So does anything September 2025 can't express.
  /\ ~IsOct2021Schema([S21 EXCEPT !.directives[1].directives = {"d"}])
  /\ ~IsOct2021Schema([S21 EXCEPT !.directives[1].locations = Append(@, "DIRECTIVE_DEFINITION")])
  \* For such a schema the fields only later editions have are fixed, so a
  \* query that doesn't select them loses nothing.
  /\ \A inc \in BOOLEAN :
       LET r == SchemaResult(S21, B21, inc) IN
       /\ \A t \in Range(r.types) : t.isOneOf = IF t.kind = "INPUT_OBJECT" THEN Some(FALSE) ELSE None
       /\ \A t \in Range(r.types) : \A v \in InputValuesOf(t) : ~v.isDeprecated /\ v.deprecationReason = None
       /\ \A d \in Range(r.directives) :
            /\ ~d.isDeprecated /\ d.deprecationReason = None
            /\ \A j \in DOMAIN d.args : ~d.args[j].isDeprecated /\ d.args[j].deprecationReason = None
  \* An October 2021 result matches October 2021's definitions, and not
  \* September 2026's.
  /\ Mismatches(S21, B21, FALSE, TRUE, Actual21(R21(FALSE))) = {}
  /\ Mismatches(S21, B21, TRUE, TRUE, Actual21(R21(TRUE))) = {}
  /\ Mismatches(S21, B, FALSE, TRUE, Actual21(R21(FALSE))) # {}

-----------------------------------------------------------------------------
(* The incremental delivery proposal's @defer and @stream *)

BID == IncrementalDeliveryBuiltins
RID == SchemaResult(S, BID, FALSE)
\* The result of a service that provides September 2026's built-in
\* directives and `names` of the proposal's two.
ProvidingOf(names) == Providing(BID, BuiltinDirectiveNames(B) \cup names)
ResultProviding(names) == ActualOf(S, ProvidingOf(names), SchemaResult(S, ProvidingOf(names), FALSE))
Both == ResultProviding({"defer", "stream"})
\* `actual` with its directive `name` replaced.
WithDirective(actual, name, directive) ==
  [actual EXCEPT !.directives =
     [i \in DOMAIN actual.directives |->
        IF actual.directives[i].name = name THEN directive ELSE actual.directives[i]]]

\* §3.13 on graphql-spec's incremental-integration branch.
IncrementalDeliveryBuiltinsFollowTheProposal == ~done =>
  /\ Names(RID.directives) = <<"d", "skip", "include", "deprecated", "specifiedBy", "oneOf", "defer", "stream">>
  \* "directive @defer(if: Boolean! = true, label: String) on
  \* FRAGMENT_SPREAD | INLINE_FRAGMENT"
  /\ LET defer == ByName(RID.directives, "defer") IN
     /\ Range(defer.locations) = {"FRAGMENT_SPREAD", "INLINE_FRAGMENT"}
     /\ Len(defer.locations) = 2
     /\ ~defer.isRepeatable
     /\ Names(defer.args) = <<"if", "label">>
     /\ defer.args[1].type = NNBoolean
     /\ defer.args[1].defaultValue = Some(Value("boolean", "true", <<>>, <<>>))
     /\ defer.args[2].type = <<Ref1("SCALAR", "String")>>
     /\ defer.args[2].defaultValue = None
  \* "directive @stream(if: Boolean! = true, label: String, initialCount:
  \* Int! = 0) on FIELD"
  /\ LET stream == ByName(RID.directives, "stream") IN
     /\ stream.locations = <<"FIELD">>
     /\ ~stream.isRepeatable
     /\ Names(stream.args) = <<"if", "label", "initialCount">>
     /\ stream.args[1] = ByName(RID.directives, "defer").args[1]
     /\ stream.args[2] = ByName(RID.directives, "defer").args[2]
     /\ stream.args[3].type = <<NonNull, Ref1("SCALAR", "Int")>>
     /\ stream.args[3].defaultValue = Some(Value("int", "0", <<>>, <<>>))
  \* "may provide the @defer and/or @stream directives": both, either or
  \* neither.
  /\ Mismatches(S, BID, FALSE, TRUE, Both) = {}
  /\ Mismatches(S, BID, FALSE, TRUE, ResultProviding({"defer"})) = {}
  /\ Mismatches(S, BID, FALSE, TRUE, ResultProviding({"stream"})) = {}
  /\ Mismatches(S, BID, FALSE, TRUE, ResultProviding({})) = {}
  /\ ResultProviding({}) = ActualOf(S, B, Result(FALSE))
  \* "If either or both of these directives are provided, they must conform
  \* to the requirements defined in this specification."
  /\ Mismatches(S, BID, FALSE, TRUE,
                WithDirective(Both, "stream", [ByName(Both.directives, "stream") EXCEPT !.args = SubSeq(@, 1, 2)]))
       = {"directive stream"}
  \* A built-in directive isn't "produced from a TypeSystemDocument", so
  \* §4.2's stable ordering doesn't fix the order of its arguments.
  \* graphql-js 17 returns @stream's as initialCount, if, label.
  /\ Mismatches(S, BID, FALSE, TRUE,
                WithDirective(Both, "stream",
                              [ByName(Both.directives, "stream") EXCEPT !.args = <<@[3], @[1], @[2]>>]))
       = {}
  /\ Mismatches(S, BID, FALSE, TRUE,
                WithDirective(Both, "defer", [ByName(Both.directives, "defer") EXCEPT !.locations = <<"FIELD">>]))
       = {"directive defer"}
  \* September 2026 has neither: a result with one isn't its.
  /\ Mismatches(S, B, FALSE, TRUE, Both) # {}
  /\ Mismatches(S, B, FALSE, TRUE, ResultProviding({"defer"})) # {}
====
