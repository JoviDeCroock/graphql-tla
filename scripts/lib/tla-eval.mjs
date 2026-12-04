// Evaluating TLA+ expressions with tla-ts and reading what it prints, for
// scripts that ask a reference module for its answers. Nothing runs when
// this module is imported.

import { runChecker } from "../../kit/checker.mjs";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(import.meta.url), "../../..");

const pool = async (items, lanes, worker) => {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(lanes, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await worker(items[index], index);
      }
    }),
  );
  return results;
};

// Runs module bodies that extend a reference, `lanes` at a time, and
// returns each one's output with line breaks collapsed (tla-ts wraps long
// values; it never breaks a string). Each body must print <<"done", ...>>
// last.
//   modules  the modules in specs/ to put beside it: the one it extends
//            first, then those that one extends
//   extend   what the body EXTENDS, when it is more than the first module
//   init     the INIT predicate, when the body defines one of its own (a
//            reference's Init has one state per test vector, and the
//            ASSUMEs here need only one)
//   sources  a module's text, by name, in place of the file: for a mutant
export const runModules = async (bodies, { modules, extend = modules[0], init = "Init", lanes = 2, sources = {} }) => {
  const dir = mkdtempSync(join(tmpdir(), "tla-eval-"));
  try {
    for (const name of modules) writeFileSync(join(dir, `${name}.tla`), sources[name] ?? readFileSync(join(root, `specs/${name}.tla`), "utf8"));
    return await pool(bodies, lanes, async (body, k) => {
      const name = `Eval${k}`;
      writeFileSync(join(dir, `${name}.tla`), `---- MODULE ${name} ----\nEXTENDS ${extend}\n\n${body}\n====\n`);
      writeFileSync(join(dir, `${name}.cfg`), `INIT ${init}\nNEXT Next\n`);
      const { status, output } = await runChecker(["-workers", "1", "-nowarning", "-config", `${name}.cfg`, `${name}.tla`], { cwd: dir });
      const flat = output.replace(/\s*\n\s*/g, " ");
      if (status !== 0 || !/<<\s*"done"/.test(flat)) {
        const lines = output.split("\n").filter((l) => /Error|error|Exception/.test(l)).slice(0, 10);
        throw new Error(`tla-ts failed:\n${lines.map((l) => l.slice(0, 400)).join("\n") || output.slice(-2000)}`);
      }
      return flat;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

// Reads one value tla-ts printed, starting at `start`: sequences and sets
// become arrays, records (and functions over strings) objects. Returns the
// value and where it ends.
export const readTla = (text, start) => {
  let i = start;
  const skip = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
  };
  const expect = (s) => {
    skip();
    if (!text.startsWith(s, i)) throw new Error(`can't read tla-ts output: expected ${s} at "${text.slice(i, i + 60)}"`);
    i += s.length;
  };
  const items = (close) => {
    const out = [];
    skip();
    if (text.startsWith(close, i)) {
      i += close.length;
      return out;
    }
    for (;;) {
      out.push(value());
      skip();
      if (text[i] === ",") {
        i++;
        continue;
      }
      expect(close);
      return out;
    }
  };
  const KEY = /\s*([A-Za-z_][A-Za-z0-9_]*)\s*\|->/y;
  const STRING = /"((?:[^"\\]|\\.)*)"/y;
  const NUMBER = /-?\d+/y;
  const value = () => {
    skip();
    if (text.startsWith("<<", i)) {
      i += 2;
      return items(">>");
    }
    if (text[i] === "{") {
      i++;
      return items("}");
    }
    if (text[i] === "[") {
      i++;
      const record = {};
      for (;;) {
        KEY.lastIndex = i;
        const m = KEY.exec(text);
        if (!m) throw new Error(`can't read tla-ts output: expected a record key at "${text.slice(i, i + 60)}"`);
        i = KEY.lastIndex;
        record[m[1]] = value();
        skip();
        if (text[i] === ",") {
          i++;
          continue;
        }
        expect("]");
        return record;
      }
    }
    if (text[i] === '"') {
      STRING.lastIndex = i;
      const m = STRING.exec(text);
      i = STRING.lastIndex;
      return JSON.parse(`"${m[1]}"`);
    }
    if (text.startsWith("TRUE", i)) {
      i += 4;
      return true;
    }
    if (text.startsWith("FALSE", i)) {
      i += 5;
      return false;
    }
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(text);
    if (!m) throw new Error(`can't read tla-ts output at "${text.slice(i, i + 60)}"`);
    i = NUMBER.lastIndex;
    return Number(m[0]);
  };
  const v = value();
  return { value: v, end: i };
};

// The values after the tag of every `<<"tag", ...>>` tla-ts printed.
export const printed = (flat, tag) => {
  const out = [];
  const re = new RegExp(`<<\\s*"${tag}",`, "g");
  for (const m of flat.matchAll(re)) out.push(readTla(flat, m.index).value.slice(1));
  return out;
};

// An empty function prints as <<>>.
export const obj = (f) => (Array.isArray(f) || f === undefined ? {} : f);

// A string as a TLA+ string literal. TLA+ knows \" \\ \t \n \f \r only;
// the callers' strings hold no other escape.
export const str = (s) => JSON.stringify(String(s));
export const seq = (items) => `<<${items.join(", ")}>>`;
