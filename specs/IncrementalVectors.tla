---- MODULE IncrementalVectors ----
(***************************************************************************)
(* Hand-written vectors for Incremental.tla: incremental streams over the  *)
(* fixtures that use @defer and @stream, each with the exact clauses of    *)
(* Incremental!StreamClauses it breaks. A stream is what an observer has:  *)
(* the resolvers that settled, in order, and each payload with how many of *)
(* them it came after. scripts/check.mjs checks this module, and the       *)
(* mutants in incremental.mutants.mjs each break one of its properties.    *)
(*                                                                         *)
(* Among them are the proposal's own examples (graphql-spec#1110, Appendix *)
(* E), on the fixtures deferStream and deferOverlap. Example 2 is valid as *)
(* printed, and so is the alternative its text names (the shared data      *)
(* under the other fragment's id). Example 1 as printed ends with          *)
(* {"hasNext": false} and never completes its stream's pending notice,     *)
(* which MapIncrementalWorkEventsToResponseEvent would (STREAM_SUCCESS:    *)
(* "Append GetCompletedEntry(stream) to completed"): it breaks             *)
(* pendingCompleted, and is valid once that notice is added.               *)
(*                                                                         *)
(* The properties are state-level (~done => ...) only so that tla-ts       *)
(* reports a failing one as a violated invariant.                          *)
(***************************************************************************)
EXTENDS Incremental, Fixtures

-----------------------------------------------------------------------------
(* Building streams *)

Leaf == LeafJson
Null == NullJson
E(key, value) == [key |-> key, value |-> value]
Obj(entries) == [kind |-> "object", value |-> "", items |-> <<>>, entries |-> entries]
List(items) == [kind |-> "list", value |-> "", entries |-> <<>>, items |-> items]

Out(kind) == [kind |-> kind, type |-> "", length |-> 0]
Object(type) == [kind |-> "object", type |-> type, length |-> 0]
Many(length) == [kind |-> "list", type |-> "", length |-> length]
S(path, outcome) == [path |-> path, outcome |-> outcome]

Notice(id, path, label) == [id |-> id, path |-> path, label |-> label]
IncE(id, subPath, data, errors) ==
  [id |-> id, subPath |-> subPath, items |-> FALSE, data |-> data, errors |-> errors]
Inc(id, subPath, data) == IncE(id, subPath, data, <<>>)
ItemsE(id, items, errors) ==
  [id |-> id, subPath |-> <<>>, items |-> TRUE, data |-> List(items), errors |-> errors]
Items(id, items) == ItemsE(id, items, <<>>)
Done(id) == [id |-> id, failed |-> FALSE, errors |-> <<>>]
Failed(id, errors) == [id |-> id, failed |-> TRUE, errors |-> errors]

InitialE(data, errors, pending, after) ==
  [hasData |-> TRUE, data |-> data, errors |-> errors, pending |-> pending,
   incremental |-> <<>>, completed |-> <<>>, hasNext |-> TRUE, after |-> after]
Initial(data, pending, after) == InitialE(data, <<>>, pending, after)
Update(pending, incremental, completed, after) ==
  [hasData |-> FALSE, data |-> NullJson, errors |-> <<>>, pending |-> pending,
   incremental |-> incremental, completed |-> completed, hasNext |-> TRUE, after |-> after]
Last(payload) == [payload EXCEPT !.hasNext = FALSE]

Fails(fixture, settles, payloads) == FailedStreamClauses(Fixtures[fixture], settles, payloads)


\* ---------------------------------------------------------------- defer
Me == <<"me">>
MeObj(entries) == Obj(<<E("me", Obj(entries))>>)
DeferBase ==
  <<S(Me, Object("User")), S(<<"me", "id">>, Out("leaf")), S(<<"me", "name">>, Out("leaf")),
    S(<<"me", "profile">>, Object("Profile"))>>
DeferSettles == DeferBase \o <<S(<<"me", "profile", "handle">>, Out("leaf")), S(<<"me", "profile", "bio">>, Out("leaf"))>>
DeferInitial == Initial(MeObj(<<E("id", Leaf), E("name", Leaf)>>), <<Notice("0", Me, "Profile")>>, 3)
Profile(handle, bio) == Obj(<<E("profile", Obj(<<E("handle", handle), E("bio", bio)>>))>>)

A1 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6))>>
HandleFails == DeferBase \o <<S(<<"me", "profile", "handle">>, Out("error"))>>
A2 == <<DeferInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<<<"me", "profile", "handle">>>>)>>, 5))>>
BioFails == DeferBase \o <<S(<<"me", "profile", "handle">>, Out("leaf")), S(<<"me", "profile", "bio">>, Out("error"))>>
A3 == <<DeferInitial, Last(Update(<<>>, <<IncE("0", <<>>, Profile(Leaf, Null), <<<<"me", "profile", "bio">>>>)>>, <<Done("0")>>, 6))>>
A4 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Null))>>, <<Done("0")>>, 6))>>
A5 == <<DeferInitial, Last(Update(<<>>, <<IncE("0", <<>>, Obj(<<E("profile", Null)>>), <<<<"me", "profile", "handle">>>>)>>, <<Done("0")>>, 5))>>
A6 == <<DeferInitial, Last(Update(<<>>, <<>>, <<Done("0")>>, 6))>>
A7 == <<DeferInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<<<"me", "profile", "handle">>>>)>>, 6))>>
A8 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf), E("profile", Obj(<<E("handle", Leaf), E("bio", Leaf)>>))>>))>>, <<Done("0")>>, 6))>>
A10 == <<Initial(MeObj(<<E("id", Leaf), E("name", Leaf)>>), <<Notice("0", Me, "Profile")>>, 2), Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6))>>
A11 == <<DeferInitial, Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6)>>
A12 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<>>, 6))>>
A13 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf)), Inc("7", <<>>, Obj(<<>>))>>, <<Done("0")>>, 6))>>
A15 == <<Initial(MeObj(<<E("id", Leaf), E("name", Leaf)>>), <<Notice("0", Me, "Other")>>, 3), Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6))>>
A16 == <<DeferInitial, Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6), Last(Update(<<>>, <<>>, <<Done("0")>>, 6))>>
A18 == <<Initial(MeObj(<<E("id", Leaf), E("name", Leaf)>>), <<Notice("0", <<>>, "Profile")>>, 3), Last(Update(<<>>, <<Inc("0", <<"me">>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6))>>
A20 == <<DeferInitial, Last(Update(<<>>, <<IncE("0", <<>>, Profile(Leaf, Null), <<<<"me", "profile", "bio">>, <<"me", "profile", "bio">>>>)>>, <<Done("0")>>, 6))>>
A21 == <<DeferInitial, Last(Update(<<>>, <<IncE("0", <<>>, Profile(Leaf, Leaf), <<<<"me", "profile", "handle">>>>)>>, <<Done("0")>>, 6))>>
A22 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("profile", Obj(<<E("bio", Leaf), E("handle", Leaf)>>))>>))>>, <<Done("0")>>, 6))>>
A24 == <<DeferInitial, Update(<<>>, <<>>, <<Done("0")>>, 6), Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<>>, 6))>>
A25 == <<Initial(MeObj(<<E("id", Leaf), E("name", Leaf)>>), <<Notice("0", Me, "Profile"), Notice("1", Me, "Profile")>>, 3), Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0"), Done("1")>>, 6))>>
A26 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("profile", Obj(<<E("handle", Leaf)>>))>>))>>, <<Done("0")>>, 6))>>
A34 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<>>)), Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6))>>
A35 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0"), Done("0")>>, 6))>>
A27 == <<DeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 5))>>



\* ---------------------------------------------------------------- deferNested
MP == <<"me", "profile">>
NestedSettles ==
  <<S(Me, Object("User")), S(MP, Object("Profile")), S(MP \o <<"handle">>, Out("leaf")),
    S(<<"me", "name">>, Out("leaf")), S(MP \o <<"bio">>, Out("leaf")), S(MP \o <<"avatar">>, Out("leaf"))>>
NestedInitial(pending) == Initial(MeObj(<<E("profile", Obj(<<E("handle", Leaf)>>))>>), pending, 3)
B1 == <<NestedInitial(<<Notice("0", Me, "Outer")>>),
        Update(<<Notice("1", MP, "Inner")>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("0", <<"profile">>, Obj(<<E("bio", Leaf)>>))>>, <<Done("0")>>, 5),
        Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("avatar", Leaf)>>))>>, <<Done("1")>>, 6))>>
B2 == <<NestedInitial(<<Notice("0", Me, "Outer"), Notice("1", MP, "Inner")>>),
        Update(<<>>, <<Inc("1", <<>>, Obj(<<E("avatar", Leaf)>>))>>, <<Done("1")>>, 6),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("0", <<"profile">>, Obj(<<E("bio", Leaf)>>))>>, <<Done("0")>>, 6))>>
B3 == <<NestedInitial(<<Notice("0", Me, "Outer"), Notice("1", MP, "Inner")>>),
        Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("1", <<>>, Obj(<<E("bio", Leaf)>>))>>, <<Done("0")>>, 5),
        Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("avatar", Leaf)>>))>>, <<Done("1")>>, 6))>>
B4 == <<NestedInitial(<<Notice("0", Me, "Outer")>>),
        Update(<<Notice("1", MP, "Inner")>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0")>>, 5),
        Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("avatar", Leaf)>>))>>, <<Done("1")>>, 6))>>
B5 == <<NestedInitial(<<Notice("0", Me, "Outer")>>),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("0", <<"profile">>, Obj(<<E("bio", Leaf), E("avatar", Leaf)>>))>>, <<Done("0")>>, 6))>>
B6 == <<NestedInitial(<<Notice("0", Me, "Outer")>>),
        Last(Update(<<Notice("1", <<"me">>, "Inner")>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("0", <<"profile">>, Obj(<<E("bio", Leaf)>>)), Inc("1", <<"profile">>, Obj(<<E("avatar", Leaf)>>))>>, <<Done("0"), Done("1")>>, 6))>>
B8 == <<NestedInitial(<<Notice("0", Me, "Outer")>>),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("0", <<"profile">>, Obj(<<E("bio", Leaf)>>)), Inc("0", <<"profile">>, Obj(<<E("avatar", Leaf)>>))>>, <<Done("0")>>, 6))>>
\* ---------------------------------------------------------------- deferRevisit
Y2 == <<"you">>
RevisitSettles ==
  <<S(Me, Object("User")), S(Y2, Object("User")), S(<<"me", "id">>, Out("leaf")),
    S(<<"you", "name">>, Out("leaf")), S(<<"me", "name">>, Out("leaf"))>>
RevisitData(me, you) == Obj(<<E("me", Obj(me)), E("you", Obj(you))>>)
RevisitInitial(pending) == Initial(RevisitData(<<E("id", Leaf)>>, <<E("name", Leaf)>>), pending, 4)
Name0 == Inc("0", <<>>, Obj(<<E("name", Leaf)>>))
R1 == <<RevisitInitial(<<Notice("0", Me, "Inner"), Notice("1", Me, "Inner")>>),
        Last(Update(<<>>, <<Name0>>, <<Done("0"), Done("1")>>, 5))>>
R2 == <<RevisitInitial(<<Notice("0", Me, "Inner")>>), Last(Update(<<>>, <<Name0>>, <<Done("0")>>, 5))>>
R3 == <<RevisitInitial(<<Notice("0", Me, "Inner"), Notice("1", Me, "Inner"), Notice("2", Me, "Inner")>>),
        Last(Update(<<>>, <<Name0>>, <<Done("0"), Done("1"), Done("2")>>, 5))>>
R4 == <<Initial(RevisitData(<<E("id", Leaf)>>, <<>>), <<Notice("0", Me, "Inner"), Notice("1", Y2, "D")>>, 4),
        Last(Update(<<>>, <<Name0, Inc("1", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0"), Done("1")>>, 5))>>
R5 == <<RevisitInitial(<<Notice("0", Me, "Inner"), Notice("1", Y2, "E")>>),
        Last(Update(<<>>, <<Name0>>, <<Done("0"), Done("1")>>, 5))>>
R6 == <<RevisitInitial(<<Notice("0", Me, "Inner"), Notice("1", Y2, "D")>>),
        Last(Update(<<>>, <<Name0>>, <<Done("0"), Done("1")>>, 5))>>

\* ---------------------------------------------------------------- deferLate
LateSettles ==
  <<S(Me, Object("User")), S(<<"me", "id">>, Out("leaf")), S(MP, Object("Profile")),
    S(MP \o <<"handle">>, Out("leaf")), S(MP \o <<"bio">>, Out("leaf"))>>
LateInitial == Initial(MeObj(<<E("id", Leaf)>>), <<Notice("0", Me, "Handle"), Notice("1", Me, "Bio")>>, 2)
Handle == Inc("0", <<>>, Obj(<<E("profile", Obj(<<E("handle", Leaf)>>))>>))
M1 == <<LateInitial, Update(<<>>, <<Handle>>, <<Done("0")>>, 4),
        Last(Update(<<>>, <<Inc("1", <<"profile">>, Obj(<<E("bio", Leaf)>>))>>, <<Done("1")>>, 5))>>
M2 == <<LateInitial, Update(<<>>, <<>>, <<Done("1")>>, 2), Last(Update(<<>>, <<Handle>>, <<Done("0")>>, 5))>>
M3 == <<LateInitial, Last(Update(<<>>, <<Handle, Inc("1", <<"profile">>, Obj(<<E("bio", Leaf)>>))>>, <<Done("0"), Done("1")>>, 5))>>
M4 == <<LateInitial, Last(Update(<<>>, <<Inc("1", <<"profile">>, Obj(<<E("bio", Leaf)>>)), Handle>>, <<Done("0"), Done("1")>>, 5))>>
\* deferLateShared: `Bio` and `Shared` share the group with `bio`.
SharedInitial ==
  Initial(MeObj(<<E("id", Leaf)>>), <<Notice("0", Me, "Handle"), Notice("1", Me, "Bio"), Notice("2", Me, "Shared")>>, 2)
SharedBio == Inc("2", <<"profile">>, Obj(<<E("bio", Leaf)>>))
M5 == <<SharedInitial, Update(<<>>, <<Handle>>, <<Done("0")>>, 4), Last(Update(<<>>, <<SharedBio>>, <<Done("1"), Done("2")>>, 5))>>
M6 == <<SharedInitial, Update(<<>>, <<>>, <<Done("1")>>, 2), Update(<<>>, <<Handle>>, <<Done("0")>>, 4),
        Last(Update(<<>>, <<SharedBio>>, <<Done("2")>>, 5))>>
M7 == <<SharedInitial, Update(<<>>, <<Handle>>, <<Done("0"), Done("1")>>, 4), Last(Update(<<>>, <<SharedBio>>, <<Done("2")>>, 5))>>
M8 == <<SharedInitial, Update(<<>>, <<Handle, SharedBio>>, <<Done("0"), Done("2")>>, 5), Last(Update(<<>>, <<>>, <<Done("1")>>, 5))>>
\* An error of the Non-Null `bio` fails the group, and so both.
SharedFails == SubSeq(LateSettles, 1, 4) \o <<S(MP \o <<"bio">>, Out("error"))>>
BioFailed(id) == Failed(id, <<MP \o <<"bio">>>>)
M9(after) == <<SharedInitial, Update(<<>>, <<>>, <<BioFailed("1"), BioFailed("2")>>, after), Last(Update(<<>>, <<Handle>>, <<Done("0")>>, 5))>>
M10 == <<SharedInitial, Last(Update(<<>>, <<Handle>>, <<Done("0"), Done("1"), BioFailed("2")>>, 5))>>
\* An error of the Non-Null `handle` nulls `profile`, after `bio` failed.
BothFail == SubSeq(LateSettles, 1, 3) \o <<S(MP \o <<"bio">>, Out("error")), S(MP \o <<"handle">>, Out("error"))>>
HandleNulled == IncE("0", <<>>, Obj(<<E("profile", Null)>>), <<MP \o <<"handle">>>>)
M11 == <<SharedInitial, Update(<<>>, <<>>, <<BioFailed("1"), BioFailed("2")>>, 4), Last(Update(<<>>, <<HandleNulled>>, <<Done("0")>>, 5))>>
M12 == <<SharedInitial, Last(Update(<<>>, <<HandleNulled>>, <<Done("0"), BioFailed("1"), BioFailed("2")>>, 5))>>
\* Shared reports the failure of the group it has with Bio, which has none.
M13 == <<SharedInitial, Update(<<>>, <<>>, <<Done("1"), BioFailed("2")>>, 4), Last(Update(<<>>, <<HandleNulled>>, <<Done("0")>>, 5))>>
M14 == <<SharedInitial, Update(<<>>, <<>>, <<BioFailed("2")>>, 4), Last(Update(<<>>, <<HandleNulled>>, <<Done("0"), Done("1")>>, 5))>>
\* An error under a null may be dropped, as in Reference.tla: a service that
\* gives up on `bio` once `profile` is null has no failure to report.
M16 == <<SharedInitial, Last(Update(<<>>, <<HandleNulled>>, <<Done("0"), Done("1"), Done("2")>>, 5))>>
\* Errors that can't be read are given as none: what they say isn't judged,
\* and the other notices are.
M15(bio) == <<SharedInitial, Last(Update(<<>>, <<Handle>>, <<Done("0"), bio, Failed("2", <<>>)>>, 5))>>
ProfileNull == <<S(Me, Object("User")), S(MP, Out("null")), S(<<"me", "name">>, Out("leaf"))>>
B7 == <<Initial(MeObj(<<E("profile", Null)>>), <<Notice("0", Me, "Outer")>>, 2),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0")>>, 3))>>

\* ---------------------------------------------------------------- deferOverlap (Appendix E, Example 2)
P == <<"person">>
PH == <<"person", "homeWorld">>
OverlapSettles ==
  <<S(P, Object("Person")), S(P \o <<"firstName">>, Out("leaf")), S(PH, Object("Planet")),
    S(PH \o <<"name">>, Out("leaf")), S(PH \o <<"terrain">>, Out("leaf")), S(P \o <<"lastName">>, Out("leaf"))>>
OverlapInitial ==
  Initial(Obj(<<E("person", Obj(<<E("firstName", Leaf)>>))>>),
          <<Notice("0", P, "homeWorldDefer"), Notice("1", P, "nameAndWorld")>>, 2)
HomeWorld == Obj(<<E("homeWorld", Obj(<<E("name", Leaf)>>))>>)
Example2 ==
  <<OverlapInitial,
    Update(<<>>, <<Inc("0", <<>>, HomeWorld), Inc("0", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>))>>, <<Done("0")>>, 5),
    Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("lastName", Leaf)>>))>>, <<Done("1")>>, 6))>>
C2 == <<OverlapInitial,
    Update(<<>>, <<Inc("1", <<>>, HomeWorld), Inc("0", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>))>>, <<Done("0")>>, 5),
    Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("lastName", Leaf)>>))>>, <<Done("1")>>, 6))>>
NameFails == <<S(P, Object("Person")), S(P \o <<"firstName">>, Out("leaf")), S(PH, Object("Planet")), S(PH \o <<"name">>, Out("error"))>>
C3 == <<OverlapInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<PH \o <<"name">>>>), Failed("1", <<PH \o <<"name">>>>)>>, 4))>>
C4 == <<OverlapInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<PH \o <<"name">>>>), Done("1")>>, 4))>>
C5 == <<OverlapInitial,
    Update(<<>>, <<Inc("0", <<>>, HomeWorld), Inc("0", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>))>>, <<Done("0")>>, 5),
    Last(Update(<<>>, <<Inc("1", <<>>, HomeWorld), Inc("1", <<>>, Obj(<<E("lastName", Leaf)>>))>>, <<Done("1")>>, 6))>>
C6 == <<OverlapInitial,
    Update(<<>>, <<Inc("0", <<>>, HomeWorld), Inc("1", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>))>>, <<Done("0")>>, 5),
    Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("lastName", Leaf)>>))>>, <<Done("1")>>, 6))>>
C8 == <<OverlapInitial, Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("lastName", Leaf)>>))>>, <<Failed("0", <<PH \o <<"name">>>>), Done("1")>>, 5))>>
Terrain == Inc("0", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>))
Both(entries) == <<OverlapInitial, Last(Update(<<>>, <<Inc("1", <<>>, Obj(entries)), Terrain>>, <<Done("0"), Done("1")>>, 6))>>
C9 == Both(<<E("homeWorld", Obj(<<E("name", Leaf)>>)), E("lastName", Leaf)>>)
C10 == Both(<<E("lastName", Leaf), E("homeWorld", Obj(<<E("name", Leaf)>>))>>)
C7 == <<OverlapInitial,
    Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("homeWorld", Obj(<<E("name", Leaf)>>)), E("lastName", Leaf)>>)), Inc("0", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>))>>, <<Done("0"), Done("1")>>, 6))>>

\* ---------------------------------------------------------------- deferPaths
PathsSettles == <<S(Me, Object("User")), S(MP, Object("Profile")), S(MP \o <<"bio">>, Out("leaf"))>>
PathsInitial == Initial(MeObj(<<E("profile", Obj(<<>>))>>), <<Notice("0", Me, "A"), Notice("1", MP, "B")>>, 2)
D1 == <<PathsInitial, Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("bio", Leaf)>>))>>, <<Done("0"), Done("1")>>, 3))>>
D2 == <<PathsInitial, Last(Update(<<>>, <<Inc("0", <<"profile">>, Obj(<<E("bio", Leaf)>>))>>, <<Done("0"), Done("1")>>, 3))>>

\* ---------------------------------------------------------------- deferList
Posts == <<"posts">>
ListSettles ==
  <<S(Posts, Many(2)), S(Posts \o <<"0">>, Object("Post")), S(Posts \o <<"1">>, Object("Post")),
    S(Posts \o <<"0", "id">>, Out("leaf")), S(Posts \o <<"1", "id">>, Out("leaf")),
    S(Posts \o <<"0", "title">>, Out("leaf")), S(Posts \o <<"1", "title">>, Out("error"))>>
PostsData == Obj(<<E("posts", List(<<Obj(<<E("id", Leaf)>>), Obj(<<E("id", Leaf)>>)>>))>>)
F1 == <<Initial(PostsData, <<Notice("0", Posts \o <<"0">>, "Title"), Notice("1", Posts \o <<"1">>, "Title")>>, 5),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("title", Leaf)>>))>>, <<Done("0"), Failed("1", <<Posts \o <<"1", "title">>>>)>>, 7))>>
F2 == <<Initial(PostsData, <<Notice("0", Posts \o <<"0">>, "Title")>>, 5),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("title", Leaf)>>))>>, <<Done("0")>>, 7))>>

\* ---------------------------------------------------------------- deferIf, deferFragmentArguments
MeSettles == <<S(Me, Object("User")), S(<<"me", "id">>, Out("leaf")), S(<<"me", "name">>, Out("leaf"))>>
\* deferIf: a fragment deferred at the root, unlabelled.
RootSettles(stats) == <<S(Me, Object("User")), S(<<"me", "id">>, Out("leaf")), S(<<"stats">>, stats)>>
RootInitial == Initial(MeObj(<<E("id", Leaf)>>), <<Notice("0", <<>>, "")>>, 2)
G1 == <<RootInitial, Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("stats", Leaf)>>))>>, <<Done("0")>>, 3))>>
G5 == <<RootInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<<<"stats">>>>)>>, 3))>>
G6 == <<RootInitial, Last(Update(<<>>, <<IncE("0", <<>>, Obj(<<E("stats", Null)>>), <<<<"stats">>>>)>>, <<Done("0")>>, 3))>>
V == <<"viewer">>
ArgsSettles == MeSettles \o <<S(V, Object("User")), S(V \o <<"id">>, Out("leaf")), S(V \o <<"name">>, Out("leaf"))>>
ArgsData(viewer) == Obj(<<E("me", Obj(<<E("id", Leaf)>>)), E("viewer", Obj(viewer))>>)
G3 == <<Initial(ArgsData(<<E("id", Leaf), E("name", Leaf)>>), <<Notice("0", Me, "Name")>>, 6), Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0")>>, 6))>>
G4 == <<Initial(ArgsData(<<E("id", Leaf)>>), <<Notice("0", Me, "Name"), Notice("1", V, "Name")>>, 6),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("1", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0"), Done("1")>>, 6))>>

\* ---------------------------------------------------------------- stream
It == <<"items">>
StreamSettles == <<S(It, Many(2)), S(It \o <<"0">>, Object("Item")), S(It \o <<"1">>, Object("Item")), S(It \o <<"0", "id">>, Out("leaf")), S(It \o <<"1", "id">>, Out("leaf"))>>
ItemsData(items) == Obj(<<E("items", List(items))>>)
Item == Obj(<<E("id", Leaf)>>)
StreamNotice == <<Notice("0", It, "items")>>
H1 == <<Initial(ItemsData(<<Item>>), StreamNotice, 5), Last(Update(<<>>, <<Items("0", <<Item>>)>>, <<Done("0")>>, 5))>>
IdFails == <<S(It, Many(2)), S(It \o <<"0">>, Object("Item")), S(It \o <<"1">>, Object("Item")), S(It \o <<"0", "id">>, Out("leaf")), S(It \o <<"1", "id">>, Out("error"))>>
H2 == <<Initial(ItemsData(<<Item>>), StreamNotice, 4), Last(Update(<<>>, <<ItemsE("0", <<Null>>, <<It \o <<"1", "id">>>>)>>, <<Done("0")>>, 5))>>
H3 == <<Initial(ItemsData(<<>>), StreamNotice, 5), Last(Update(<<>>, <<Items("0", <<Item, Item>>)>>, <<Done("0")>>, 5))>>
H4 == <<Initial(ItemsData(<<Item, Item>>), StreamNotice, 5), Last(Update(<<>>, <<>>, <<Done("0")>>, 5))>>
H6 == <<Initial(ItemsData(<<Item>>), StreamNotice, 5), Last(Update(<<>>, <<Items("0", <<Item, Item>>)>>, <<Done("0")>>, 5))>>
H7 == <<Initial(ItemsData(<<Item>>), StreamNotice, 5), Last(Update(<<>>, <<>>, <<Done("0")>>, 5))>>
H8 == <<Initial(ItemsData(<<Item>>), StreamNotice, 4), Last(Update(<<>>, <<>>, <<Failed("0", <<It \o <<"1", "id">>>>)>>, 5))>>
H9 == <<Initial(ItemsData(<<Item>>), StreamNotice, 4), Last(Update(<<>>, <<Items("0", <<Item>>)>>, <<Done("0")>>, 4))>>
H11 == <<Initial(ItemsData(<<Item>>), StreamNotice, 5), Last(Update(<<>>, <<Inc("0", <<"0">>, Obj(<<>>)), Items("0", <<Item>>)>>, <<Done("0")>>, 5))>>
H10 == <<Initial(ItemsData(<<Item>>), StreamNotice, 4), Last(Update(<<>>, <<ItemsE("0", <<Item>>, <<It \o <<"1", "id">>>>)>>, <<Done("0")>>, 5))>>

\* ---------------------------------------------------------------- streamNonNull
FI == <<"feed", "items">>
NonNullSettles(second) == <<S(<<"feed">>, Object("Feed")), S(FI, Many(2)), S(FI \o <<"0">>, Object("Item")), S(FI \o <<"0", "name">>, Out("leaf")), S(FI \o <<"1">>, second)>>
FeedData(items) == Obj(<<E("feed", Obj(<<E("items", List(items))>>))>>)
Named == Obj(<<E("name", Leaf)>>)
I1 == <<Initial(FeedData(<<Named>>), <<Notice("0", FI, "items")>>, 4), Last(Update(<<>>, <<>>, <<Failed("0", <<FI \o <<"1">>>>)>>, 5))>>
I3 == <<Initial(FeedData(<<Named>>), <<Notice("0", FI, "items")>>, 4), Last(Update(<<>>, <<ItemsE("0", <<Null>>, <<FI \o <<"1">>>>)>>, <<Done("0")>>, 5))>>
I4 == <<Initial(FeedData(<<Named>>), <<Notice("0", FI, "items")>>, 4), Last(Update(<<>>, <<>>, <<Done("0")>>, 5))>>

\* ---------------------------------------------------------------- deferStream (Appendix E, Example 1)
PF == <<"person", "films">>
Film(i) == <<S(PF \o <<i>>, Object("Film")), S(PF \o <<i, "title">>, Out("leaf"))>>
Example1Settles ==
  <<S(P, Object("Person")), S(P \o <<"name">>, Out("leaf")), S(PF, Many(3))>> \o Film("0")
    \o <<S(PH, Object("Planet")), S(PH \o <<"name">>, Out("leaf"))>> \o Film("1") \o Film("2")
Titled == Obj(<<E("title", Leaf)>>)
Example1(last) ==
  <<Initial(Obj(<<E("person", Obj(<<E("name", Leaf), E("films", List(<<Titled>>))>>))>>),
            <<Notice("0", P, "homeWorldDefer"), Notice("1", PF, "filmsStream")>>, 5),
    Update(<<>>, <<Inc("0", <<>>, Obj(<<E("homeWorld", Obj(<<E("name", Leaf)>>))>>)), Items("1", <<Titled>>)>>, <<Done("0")>>, 9),
    Update(<<>>, <<Items("1", <<Titled>>)>>, <<>>, 11),
    Last(Update(<<>>, <<>>, last, 11))>>

\* ---------------------------------------------------------------- streamItems
ItemsSettles == <<S(It, Many(1)), S(It \o <<"0">>, Object("Item")), S(It \o <<"0", "id">>, Out("leaf")), S(It \o <<"0", "name">>, Out("leaf"))>>
J1 == <<Initial(ItemsData(<<>>), StreamNotice, 1),
        Update(<<Notice("1", It \o <<"0">>, "name")>>, <<Items("0", <<Item>>)>>, <<Done("0")>>, 3),
        Last(Update(<<>>, <<Inc("1", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("1")>>, 4))>>
J2 == <<Initial(ItemsData(<<>>), StreamNotice, 1),
        Last(Update(<<>>, <<Items("0", <<Obj(<<E("id", Leaf), E("name", Leaf)>>)>>)>>, <<Done("0")>>, 4))>>
J3 == <<Initial(ItemsData(<<>>), StreamNotice, 1),
        Last(Update(<<>>, <<Items("0", <<Item>>)>>, <<Done("0")>>, 4))>>


\* ---------------------------------------------------------------- streamInDefer
MI == <<"me", "items">>
InDeferSettles ==
  <<S(Me, Object("User")), S(<<"me", "id">>, Out("leaf")), S(MI, Many(2)),
    S(MI \o <<"0">>, Object("Item")), S(MI \o <<"0", "id">>, Out("leaf")),
    S(MI \o <<"1">>, Object("Item")), S(MI \o <<"1", "id">>, Out("leaf"))>>
InDeferInitial == Initial(MeObj(<<E("id", Leaf)>>), <<Notice("0", Me, "Items")>>, 2)
N1 == <<InDeferInitial,
        Update(<<Notice("1", MI, "items")>>, <<Inc("0", <<>>, Obj(<<E("items", List(<<>>))>>))>>, <<Done("0")>>, 3),
        Last(Update(<<>>, <<Items("1", <<Item, Item>>)>>, <<Done("1")>>, 7))>>
N2 == <<InDeferInitial, Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("items", List(<<Item, Item>>))>>))>>, <<Done("0")>>, 7))>>
N3 == <<Initial(MeObj(<<E("id", Leaf)>>), <<Notice("0", Me, "Items"), Notice("1", MI, "items")>>, 2),
        Update(<<>>, <<Inc("0", <<>>, Obj(<<E("items", List(<<>>))>>))>>, <<Done("0")>>, 3),
        Last(Update(<<>>, <<Items("1", <<Item, Item>>)>>, <<Done("1")>>, 7))>>

\* ---------------------------------------------------------------- notices, errors, repeated spreads
A14 == <<Initial(Obj(<<E("person", Obj(<<E("firstName", Leaf)>>))>>), <<Notice("0", P, "homeWorldDefer"), Notice("0", P, "nameAndWorld")>>, 2),
    Last(Update(<<>>, <<Inc("0", <<>>, HomeWorld), Inc("0", <<"homeWorld">>, Obj(<<E("terrain", Leaf)>>)), Inc("0", <<>>, Obj(<<E("lastName", Leaf)>>))>>, <<Done("0")>>, 6))>>
NameErrors == <<S(Me, Object("User")), S(<<"me", "id">>, Out("leaf")), S(<<"me", "name">>, Out("error")),
    S(<<"me", "profile">>, Object("Profile")), S(<<"me", "profile", "handle">>, Out("leaf")), S(<<"me", "profile", "bio">>, Out("leaf"))>>
InitialWith(errors) == InitialE(MeObj(<<E("id", Leaf), E("name", Null)>>), errors, <<Notice("0", Me, "Profile")>>, 3)
Rest == Last(Update(<<>>, <<Inc("0", <<>>, Profile(Leaf, Leaf))>>, <<Done("0")>>, 6))
A28 == <<InitialWith(<<<<"me", "name">>>>), Rest>>
A29 == <<InitialWith(<<>>), Rest>>
A30 == <<InitialWith(<<<<"me", "name">>, <<"me", "name">>>>), Rest>>
A31 == <<InitialE(MeObj(<<E("id", Leaf), E("name", Leaf)>>), <<<<"me", "id">>>>, <<Notice("0", Me, "Profile")>>, 3), Rest>>
A32 == <<DeferInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<<<"me", "profile", "handle">>, <<"me", "profile", "handle">>>>)>>, 5))>>
A33 == <<DeferInitial, Last(Update(<<>>, <<>>, <<Failed("0", <<<<"me", "profile", "bio">>>>)>>, 5))>>
J5 == <<Initial(ItemsData(<<>>), StreamNotice, 1),
        Last(Update(<<>>, <<Items("0", <<Obj(<<E("name", Leaf), E("id", Leaf)>>)>>)>>, <<Done("0")>>, 4))>>
I5 == <<Initial(FeedData(<<Named>>), <<Notice("0", FI, "items")>>, 4), Last(Update(<<>>, <<>>, <<Failed("0", <<<<"feed">>>>)>>, 5))>>
J4 == <<Initial(ItemsData(<<>>), <<Notice("0", It, "items"), Notice("1", It \o <<"0">>, "name")>>, 4),
        Last(Update(<<>>, <<Items("0", <<Item>>), Inc("1", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0"), Done("1")>>, 4))>>
Y == <<"you">>
SpreadsSettles == <<S(Me, Object("User")), S(Y, Object("User")), S(Y \o <<"name">>, Out("leaf")), S(Me \o <<"name">>, Out("leaf"))>>
SpreadsData(you) == Obj(<<E("me", Obj(<<>>)), E("you", Obj(you))>>)
K1 == <<Initial(SpreadsData(<<E("name", Leaf)>>), <<Notice("0", Me, "A"), Notice("1", Me, "B")>>, 3),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0"), Done("1")>>, 4))>>
K2 == <<Initial(SpreadsData(<<>>), <<Notice("0", Me, "A"), Notice("1", Me, "B"), Notice("2", Y, "C")>>, 4),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>)), Inc("2", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0"), Done("1"), Done("2")>>, 4))>>
K3 == <<Initial(SpreadsData(<<E("name", Leaf)>>), <<Notice("0", Me, "A")>>, 4),
        Last(Update(<<>>, <<Inc("0", <<>>, Obj(<<E("name", Leaf)>>))>>, <<Done("0")>>, 4))>>
\* ---------------------------------------------------------------- streamIf: a list of lists
Rows == <<"rows">>
RowsSettles ==
  <<S(Rows, Many(1)), S(Rows \o <<"0">>, Many(1)), S(Rows \o <<"0", "0">>, Object("Item")),
    S(Rows \o <<"0", "0", "id">>, Out("leaf"))>>
RowsData(rows) == Obj(<<E("rows", List(rows))>>)
Row == List(<<Obj(<<E("id", Leaf)>>)>>)
L1 == <<Initial(RowsData(<<>>), <<Notice("0", Rows, "")>>, 4), Last(Update(<<>>, <<Items("0", <<Row>>)>>, <<Done("0")>>, 4))>>
L2 == <<Initial(RowsData(<<List(<<>>)>>), <<Notice("0", Rows \o <<"0">>, "")>>, 4),
        Last(Update(<<>>, <<Items("0", <<Obj(<<E("id", Leaf)>>)>>)>>, <<Done("0")>>, 4))>>

VARIABLE done
Init == done = FALSE
Next == UNCHANGED done

-----------------------------------------------------------------------------
(* Properties *)

ProposalExamplesHold == ~done =>
  /\ Fails("deferOverlap", OverlapSettles, Example2) = {} \* Example2
  /\ Fails("deferOverlap", OverlapSettles, C2) = {} \* C2 shared under other id
  /\ Fails("deferStream", Example1Settles, Example1(<<>>)) = {"pendingCompleted"} \* Example1 as printed: pendingCompleted
  /\ Fails("deferStream", Example1Settles, Example1(<<Done("1")>>)) = {} \* Example1 with completion

DeferredFragmentsHold == ~done =>
  /\ Fails("defer", DeferSettles, A1) = {} \* A1
  /\ Fails("defer", HandleFails, A2) = {} \* A2
  /\ Fails("defer", BioFails, A3) = {} \* A3
  /\ Fails("defer", HandleFails, A5) = {"dataMatches"} \* A5 dataMatches (failed sent)
  /\ Fails("defer", DeferSettles, A6) = {"completedMatches"} \* A6 completedMatches
  /\ Fails("defer", DeferSettles, A7) = {"completedMatches"} \* A7 completedMatches
  /\ Fails("defer", DeferSettles, A8) = {"dataMatches"} \* A8 dataMatches (name twice)
  /\ Fails("defer", DeferSettles, A10) = {"complete", "dataMatches"} \* A10 complete
  /\ Fails("defer", DeferSettles, A26) = {"dataMatches"} \* A26 dataMatches partial group
  /\ Fails("defer", DeferSettles, A27) = {"complete"} \* A27 complete (bio unsettled)
  /\ Fails("defer", DeferSettles, A34) = {"dataMatches"} \* A34 dataMatches: an incremental object result with no field
  /\ Fails("deferList", ListSettles, F1) = {} \* F1 list
  /\ Fails("deferList", ListSettles, F2) = {"complete", "dataMatches"} \* F2 dataMatches: item 1 not deferred, title missing
  /\ Fails("deferIf_on", RootSettles(Out("leaf")), G1) = {} \* G1 no label
  /\ Fails("deferIf_off", RootSettles(Out("leaf")), G1) = {"complete", "dataMatches", "pendingKnown", "incrementalOwner"} \* G2 pendingKnown: if false
  /\ Fails("deferIf_on", RootSettles(Out("error")), G5) = {} \* G5 a fragment at the root fails
  /\ Fails("deferIf_on", RootSettles(Out("error")), G6) = {"dataMatches"} \* G6 dataMatches: null for a Non-Null root field
  /\ Fails("deferIf_on", RootSettles(Out("leaf")), G5) = {"completedMatches"} \* G7 completedMatches: nothing failed
  /\ Fails("deferFragmentArguments", ArgsSettles, G3) = {} \* G3 fragment variable
  /\ Fails("deferFragmentArguments", ArgsSettles, G4) = {"dataMatches", "pendingKnown", "incrementalOwner"} \* G4 pendingKnown: off under viewer

ExecutionPlansHold == ~done =>
  /\ Fails("deferNested", NestedSettles, B1) = {} \* B1
  /\ Fails("deferNested", NestedSettles, B2) = {} \* B2 inner announced early
  /\ Fails("deferNested", NestedSettles, B3) = {"incrementalOwner"} \* B3 incrementalOwner
  /\ Fails("deferNested", NestedSettles, B4) = {"completedMatches"} \* B4 completedMatches (bio missing)
  /\ Fails("deferNested", NestedSettles, B5) = {} \* B5 inner inlined into outer
  /\ Fails("deferNested", NestedSettles, B6) = {"dataMatches", "pendingKnown", "incrementalOwner"} \* B6 pendingKnown (inner at me)
  /\ Fails("deferNested", ProfileNull, B7) = {} \* B7 profile null
  /\ Fails("deferNested", NestedSettles, B8) = {"dataMatches"} \* B8 dataMatches: an execution group in two parts
  /\ Fails("deferOverlap", NameFails, C3) = {} \* C3 both fail
  /\ Fails("deferOverlap", NameFails, C4) = {"completedMatches"} \* C4 completedMatches (one fails only)
  /\ Fails("deferOverlap", OverlapSettles, C5) = {"dataMatches"} \* C5 dataMatches (shared twice)
  /\ Fails("deferOverlap", OverlapSettles, C6) = {"incrementalOwner"} \* C6 incrementalOwner (terrain under 1)
  /\ Fails("deferOverlap", OverlapSettles, C7) = {"incrementalOwner"} \* C7 incrementalOwner (lastName merged under 0)
  /\ Fails("deferOverlap", NameFails \o <<S(P \o <<"lastName">>, Out("leaf"))>>, C8) = {"completedMatches"} \* C8 completedMatches: its own group came, the shared one failed
  /\ Fails("deferOverlap", OverlapSettles, C9) = {} \* C9 two groups in one result
  /\ Fails("deferOverlap", OverlapSettles, C10) = {"keyOrder"} \* C10 keyOrder: two groups in one result, out of collected order
  /\ Fails("deferRevisit", RevisitSettles, R4) = {"dataMatches"} \* R4 dataMatches: name is also selected outside D, by a later plain spread
  /\ Fails("deferRevisit", RevisitSettles, R5) = {"pendingKnown"} \* R5 pendingKnown: E's spread is skipped, its fragment was visited outside a @defer
  /\ Fails("deferRevisit", RevisitSettles, R6) = {} \* R6 D announced, with nothing of its own
  /\ Fails("deferLate", LateSettles, M1) = {} \* M1 a fragment's data under an object another fragment brings
  /\ Fails("deferLate", LateSettles, M2) = {"completedMatches"} \* M2 completedMatches: completed before that object came, and bio never sent
  /\ Fails("deferLate", LateSettles, M3) = {} \* M3 both in one result
  /\ Fails("deferLate", LateSettles, M4) = {"dataMatches", "completedMatches"} \* M4 dataMatches: bio before the object it goes in, so the client never has it
  /\ Fails("deferLateShared", LateSettles, M5) = {} \* M5 a group two fragments share, under an object a third brings
  /\ Fails("deferLateShared", LateSettles, M6) = {"completedMatches"} \* M6 completedMatches: Bio completed before that object came, and Shared brings bio later
  /\ Fails("deferLateShared", LateSettles, M7) = {"completedMatches"} \* M7 completedMatches: Bio completed with the object, before bio
  /\ Fails("deferLateShared", LateSettles, M8) = {} \* M8 Bio completed after its data came under Shared
  /\ Fails("deferLateShared", SharedFails, M9(5)) = {} \* M9 a failure told before the object it is under has come
  /\ Fails("deferLateShared", SharedFails, M9(4)) = {"completedMatches"} \* M9 completedMatches: told before bio settled
  /\ Fails("deferLateShared", SharedFails, M10) = {"completedMatches"} \* M10 completedMatches: of two fragments that share a failed group, one completed without errors
  /\ Fails("deferLateShared", BothFail, M11) = {} \* M11 a failure told before the object it is under was nulled
  /\ Fails("deferLateShared", BothFail, M12) = {} \* M12 both in one result
  /\ Fails("deferLateShared", BothFail, M13) = {"completedMatches"} \* M13 completedMatches: one fragment reports the failed group, the other completes without errors
  /\ Fails("deferLateShared", BothFail, M14) = {"completedMatches"} \* M14 completedMatches: so too once the object was nulled
  /\ Fails("deferLateShared", BothFail, M16) = {} \* M16 neither reports it, once the object was nulled
  /\ Fails("deferLateShared", SharedFails, M15(BioFailed("1"))) = {} \* M15 errors that can't be read
  /\ Fails("deferLateShared", SharedFails, M15(Done("1"))) = {"completedMatches"} \* M15 completedMatches: bio never came, whatever Shared's errors say
  /\ Fails("deferPaths", PathsSettles, D1) = {} \* D1 longest path
  /\ Fails("deferPaths", PathsSettles, D2) = {"incrementalOwner"} \* D2 incrementalOwner (shorter path)
  /\ Fails("deferSpreads", SpreadsSettles, K1) = {} \* K1 spreads
  /\ Fails("deferSpreads", SpreadsSettles, K2) = {"dataMatches"} \* K2 dataMatches: C has nothing of its own
  /\ Fails("deferSpreads", SpreadsSettles, K3) = {"dataMatches"} \* K3 only A acted on

StreamsHold == ~done =>
  /\ Fails("stream", StreamSettles, H1) = {} \* H1 stream
  /\ Fails("stream", IdFails, H2) = {} \* H2 item error
  /\ Fails("stream", StreamSettles, H3) = {"initialCount"} \* H3 initialCount
  /\ Fails("stream", StreamSettles, H4) = {} \* H4 more initial items
  /\ Fails("stream", StreamSettles, H6) = {"dataMatches", "completedMatches"} \* H6 dataMatches: too many items
  /\ Fails("stream", StreamSettles, H7) = {"completedMatches"} \* H7 completedMatches: items missing
  /\ Fails("stream", IdFails, H8) = {"completedMatches"} \* H8 completedMatches: nullable item fails stream
  /\ Fails("stream", StreamSettles, H9) = {"complete"} \* H9 complete: item not settled
  /\ Fails("stream", IdFails, H10) = {"dataMatches"} \* H10 dataMatches: errored item sent as value
  /\ Fails("stream", StreamSettles, H11) = {"dataMatches", "incrementalOwner"} \* H11 incrementalOwner: an incremental object result under a stream's id
  /\ Fails("streamNonNull", NonNullSettles(Out("error")), I1) = {} \* I1 stream fails (error)
  /\ Fails("streamNonNull", NonNullSettles(Out("null")), I1) = {} \* I2 stream fails (null)
  /\ Fails("streamNonNull", NonNullSettles(Out("null")), I3) = {"dataMatches"} \* I3 dataMatches: null for Non-Null item
  /\ Fails("streamNonNull", NonNullSettles(Out("error")), I4) = {"completedMatches"} \* I4 completedMatches: failure hidden
  /\ Fails("streamItems", ItemsSettles, J1) = {} \* J1 defer in stream item
  /\ Fails("streamItems", ItemsSettles, J2) = {} \* J2 defer ignored in item
  /\ Fails("streamItems", ItemsSettles, J3) = {"dataMatches"} \* J3 dataMatches: name lost
  /\ Fails("streamItems", ItemsSettles, J5) = {"keyOrder"} \* J5 keyOrder: an item's keys out of order
  /\ Fails("streamNonNull", NonNullSettles(Out("error")), I5) = {"completedMatches"} \* I5 completedMatches: the stream failed, but not on this error
  /\ Fails("streamInDefer", InDeferSettles, N1) = {} \* N1 a stream inside a deferred fragment
  /\ Fails("streamInDefer", InDeferSettles, N2) = {} \* N2 only the @defer acted on
  /\ Fails("streamInDefer", InDeferSettles, N3) = {"pendingKnown"} \* N3 pendingKnown: the stream announced before its list is with the client
  /\ Fails("streamIf_on", RowsSettles, L1) = {} \* L1 a list of lists: each item is an inner list
  /\ Fails("streamIf_on", RowsSettles, L2) = {"dataMatches", "pendingKnown", "incrementalOwner"} \* L2 pendingKnown: only the outermost list is streamed
  /\ Fails("streamIf_off", RowsSettles, L1) = {"dataMatches", "pendingKnown", "incrementalOwner"} \* L3 pendingKnown: if false

NoticesHold == ~done =>
  /\ Fails("defer", DeferSettles, A11) = {"hasNext"} \* A11 hasNext
  /\ Fails("defer", DeferSettles, A12) = {"pendingCompleted"} \* A12 pendingCompleted
  /\ Fails("defer", DeferSettles, A13) = {"incrementalKnown"} \* A13 incrementalKnown
  /\ Fails("defer", DeferSettles, A15) = {"complete", "dataMatches", "pendingKnown", "incrementalOwner"} \* A15 pendingKnown..
  /\ Fails("defer", DeferSettles, A16) = {"completedKnown"} \* A16 completedKnown
  /\ Fails("defer", DeferSettles, A18) = {"complete", "dataMatches", "pendingKnown", "incrementalOwner"} \* A18 pendingKnown..
  /\ Fails("defer", DeferSettles, A24) = {"incrementalKnown", "completedMatches"} \* A24 incrementalKnown
  /\ Fails("defer", DeferSettles, A25) = {"pendingKnown"} \* A25 pendingKnown twice
  /\ Fails("defer", DeferSettles, A35) = {"completedKnown"} \* A35 completedKnown: one id twice in one result
  /\ Fails("deferRevisit", RevisitSettles, R1) = {} \* R1 one @defer reached through two usages, announced twice
  /\ Fails("deferRevisit", RevisitSettles, R2) = {} \* R2 announced once
  /\ Fails("deferRevisit", RevisitSettles, R3) = {"pendingKnown"} \* R3 pendingKnown: three notices for two usages
  /\ Fails("deferOverlap", OverlapSettles, A14) = {"pendingIdUnique", "incrementalOwner"} \* A14 pendingIdUnique
  /\ Fails("streamItems", ItemsSettles, J4) = {"pendingKnown"} \* J4 pendingKnown: item not with the client

ErrorsHold == ~done =>
  /\ Fails("defer", BioFails, A4) = {"nullsExplained"} \* A4 nullsExplained
  /\ Fails("defer", BioFails, A20) = {"errorPathsUnique"} \* A20 errorPathsUnique
  /\ Fails("defer", DeferSettles, A21) = {"errorsWereRaised", "errorsInsideNulls"} \* A21 errorsWereRaised
  /\ Fails("defer", DeferSettles, A22) = {"keyOrder"} \* A22 keyOrder
  /\ Fails("defer", NameErrors, A28) = {} \* A28 initial error
  /\ Fails("defer", NameErrors, A29) = {"nullsExplained"} \* A29 nullsExplained initial
  /\ Fails("defer", NameErrors, A30) = {"errorPathsUnique"} \* A30 errorPathsUnique initial
  /\ Fails("defer", DeferSettles, A31) = {"errorsWereRaised", "errorsInsideNulls"} \* A31 errorsWereRaised initial
  /\ Fails("defer", HandleFails, A32) = {"errorPathsUnique"} \* A32 errorPathsUnique completion
  /\ Fails("defer", HandleFails, A33) = {"completedMatches"} \* A33 completedMatches: error isn't the cause

====
