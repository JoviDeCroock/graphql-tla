// The parse vectors of the fragment arguments proposal (graphql-spec#1081):
// the source texts scripts/generate-vectors-fragment-arguments.mjs asks
// Parser.tla about. It only defines things: nothing runs when it is
// imported.
//
// The proposal changes two productions:
//
//   FragmentSpread : ... FragmentName Arguments? Directives?
//   FragmentDefinition : Description? fragment FragmentName
//     VariablesDefinition? TypeCondition Directives? SelectionSet
//
// Each seed below is a document that uses one of them, or both. Its
// neighbours are the seed with one token of that syntax deleted, replaced,
// inserted or swapped with the next, so that a rejected source sits one
// edit away from an accepted one.

// The seeds, each with the production its new syntax belongs to. `full`
// seeds get every edit; the others only deletions and swaps.
export const SEEDS = [
  { production: "FragmentSpread", full: true, source: "{...F(a: 1)}" },
  { production: "FragmentDefinition", full: true, source: "fragment F($a: Int) on T {a}" },
  // Arguments, not Arguments[Const]: a spread's argument may be a variable,
  // at any depth. A spread's arguments come before its directives.
  { production: "FragmentSpread", source: "{...F(a: $v, b: [$w])}" },
  { production: "FragmentSpread", source: "{...F(a: {k: $v}) @d(x: $v)}" },
  { production: "FragmentSpread", source: "{...F(a: 1, a: 2)}" },
  { production: "FragmentSpread", source: '{a ...F(a: "s", b: E, c: null, d: 1.5, e: true) b}' },
  { production: "FragmentSpread", source: "{a {...query(on: 1)}}" },
  // A VariableDefinition is the operation's: Description? Variable : Type
  // DefaultValue? Directives[Const]?
  { production: "FragmentDefinition", source: "fragment F($a: Int! = 50, $b: [T]) on T @d {a}" },
  { production: "FragmentDefinition", source: '"d" fragment F("e" $a: Int = 1 @x(y: 2)) on T {a}' },
  { production: "FragmentDefinition", source: "fragment F($on: Int, $fragment: Int) on on {a}" },
  { production: "FragmentDefinition", source: "fragment F($a: [[Int!]]! = [[1]]) on T {a(x: $a)}" },
  // A spread forwards its fragment's variable to another spread.
  { production: "FragmentSpread", source: "fragment F($a: Int) on Q {f(x: $a) ...G(b: $a)}" },
];

// Tokens put in place of one of a seed's, or before it.
const POOL = ["(", ")", ":", "$", "x", "1", "@", "{", "}", "on", "...", "=", "!"];

const TOKEN = /"(?:[^"\\]|\\.)*"|\.\.\.|[A-Za-z_][A-Za-z0-9_]*|-?\d+(?:\.\d+)?|[!$&()=:@[\]{}|]/g;
export const tokens = (source) => source.match(TOKEN);

// The tokens of the proposal's syntax in a seed: from the name before a `(`
// that follows a spread's or a fragment's name, to the token after its `)`.
const zones = (toks) => {
  const inZone = new Set();
  for (let i = 0; i + 2 < toks.length; i++) {
    const afterName = (toks[i] === "..." || toks[i] === "fragment") && /^[A-Za-z_]/.test(toks[i + 1]) && toks[i + 2] === "(";
    if (!afterName) continue;
    let depth = 0;
    let end = i + 2;
    for (let j = i + 2; j < toks.length; j++) {
      if (toks[j] === "(") depth++;
      if (toks[j] === ")" && --depth === 0) {
        end = j;
        break;
      }
    }
    for (let j = i + 1; j <= Math.min(end + 1, toks.length - 1); j++) inZone.add(j);
  }
  return [...inZone].sort((a, b) => a - b);
};

const spaced = (toks) => toks.join(" ");

// A seed's neighbours: [{ source, edit }], each one edit from the seed's
// tokens written with a space between them.
export const neighbours = (seed) => {
  const toks = tokens(seed.source);
  const out = [];
  const add = (edited, edit) => out.push({ source: spaced(edited), edit });
  for (const i of zones(toks)) {
    add(toks.toSpliced(i, 1), `without \`${toks[i]}\``);
    if (i + 1 < toks.length && toks[i] !== toks[i + 1]) add(toks.toSpliced(i, 2, toks[i + 1], toks[i]), `\`${toks[i]}\` and \`${toks[i + 1]}\` swapped`);
    if (!seed.full) continue;
    for (const t of POOL) {
      if (t !== toks[i]) add(toks.toSpliced(i, 1, t), `\`${t}\` for \`${toks[i]}\``);
      add(toks.toSpliced(i, 0, t), `\`${t}\` before \`${toks[i]}\``);
    }
  }
  return out;
};

// A seed's tokens with a space between them: the accepted sibling of its
// neighbours.
export const spacedSeed = (seed) => spaced(tokens(seed.source));
