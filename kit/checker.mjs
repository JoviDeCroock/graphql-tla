// The model checker that evaluates every TLA+ module the kit and the
// scripts write. By default it is the tla-ts CLI this package depends on,
// run with the current Node. Another checker can stand in if it takes the
// same arguments (`-workers N`, `-config F.cfg`, `F.tla`) and prints what
// tla-ts prints (PrintT values, and `Error:` lines when something fails):
//
//   TLA_CHECKER="<command>"   in the environment, or
//   --checker "<command>"     (or --checker=<command>) on any command line
//                             that runs the checker: the kit's CLI and the
//                             scripts in scripts/
//
// A command that names a .js, .mjs or .cjs file runs as a Node script with
// the current Node, so Node options (a bigger stack) still apply. Anything
// else runs as an executable: the command is split on whitespace, with
// single or double quotes grouping, and the checker's arguments follow it,
// for example TLA_CHECKER="java -cp tla2tools.jar tlc2.TLC".
//
// --checker is taken out of process.argv when this module loads, so the
// script's own argument parsing never sees it, and it is passed on to child
// processes as TLA_CHECKER. Import this module before reading process.argv.
//
// TLA_CACHE=<directory> in the environment keeps each finished run's result
// there, and a run with the same inputs reads it instead of running. The
// inputs are the checker (tla-ts's version), Node's version, the arguments,
// the stack, the config, and the text of every module the run can reach. See
// cacheKey and isFinal below for what is never kept. Without TLA_CACHE
// nothing is read or written.

import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

// tla-ts exports only its package.json and its library, so its CLI is found
// next to the package.json, wherever the package manager put it.
const TLA_TS = createRequire(import.meta.url).resolve("tla-ts/package.json");
const DEFAULT = join(dirname(TLA_TS), "dist/cli.js");

const fromArgv = () => {
  const argv = process.argv;
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === "--checker") {
      if (i + 1 >= argv.length) throw new Error("--checker needs a command");
      return argv.splice(i, 2)[1];
    }
    if (argv[i].startsWith("--checker=")) return argv.splice(i, 1)[0].slice("--checker=".length);
  }
  return undefined;
};

const flagged = fromArgv();
if (flagged !== undefined) process.env.TLA_CHECKER = flagged;

// Splits a command into words: whitespace separates, quotes group, and a
// backslash escapes the next character outside single quotes.
export const splitCommand = (command) => {
  const words = [];
  let word = "";
  let quote = null;
  let started = false;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < command.length) word += command[++i];
      else word += c;
    } else if (c === "'" || c === '"') {
      quote = c;
      started = true;
    } else if (c === "\\" && i + 1 < command.length) {
      word += command[++i];
      started = true;
    } else if (/\s/.test(c)) {
      if (started) words.push(word);
      word = "";
      started = false;
    } else {
      word += c;
      started = true;
    }
  }
  if (quote) throw new Error(`unclosed ${quote} in checker command: ${command}`);
  if (started) words.push(word);
  return words;
};

// The checker in use: { command, words, node }. `node` says whether it runs
// as a Node script (words[0] is then the script).
export const checker = () => {
  const command = process.env.TLA_CHECKER?.trim() || DEFAULT;
  const words = command === DEFAULT ? [DEFAULT] : splitCommand(command);
  if (words.length === 0) throw new Error("TLA_CHECKER is empty");
  return { command, words, node: words.length === 1 && /\.[cm]?js$/.test(words[0]) };
};

// Runs a Node script in a worker thread with a large stack, for modules that
// recurse deeper than Node's default stack allows.
const BIG_STACK = `
import { Worker } from "node:worker_threads";
const [script, ...args] = process.argv.slice(1);
const worker = new Worker(script, { argv: args, execArgv: [], resourceLimits: { stackSizeMb: 1024, maxOldGenerationSizeMb: 8192 } });
worker.on("exit", (code) => process.exit(code));
worker.on("error", (error) => { console.error(error); process.exit(1); });
`;

// ---------------------------------------------------------------------------
// The cache

const CACHE_FORMAT = 1;

// The key of a run, or undefined for one that can't be kept: another checker
// than tla-ts, whose version this can't know, or arguments whose module or
// config isn't a file in cwd.
//
// A module is loaded because its name is in the text of one already loaded
// (EXTENDS, INSTANCE), so every word of a module's text that names a .tla
// file in cwd counts as a module it reaches, even one in a comment. That can
// only add inputs, never miss one.
export const cacheKey = (args, { cwd = process.cwd(), stack } = {}) => {
  const { command } = checker();
  const file = args.at(-1);
  if (command !== DEFAULT || !file?.endsWith(".tla") || !existsSync(join(cwd, file))) return undefined;
  // A module elsewhere loads its own directory's modules, not cwd's.
  if (basename(file) !== file) return undefined;
  const flag = args.indexOf("-config");
  const config = flag === -1 ? file.replace(/\.tla$/, ".cfg") : args[flag + 1];
  if (!existsSync(join(cwd, config))) return undefined;

  const available = new Set(readdirSync(cwd).filter((f) => f.endsWith(".tla")).map((f) => f.slice(0, -".tla".length)));
  const modules = new Map();
  const visit = (name) => {
    if (modules.has(name)) return;
    const text = readFileSync(join(cwd, `${name}.tla`), "utf8");
    modules.set(name, text);
    for (const word of new Set(text.match(/\w+/g))) if (available.has(word)) visit(word);
  };
  visit(file.slice(0, -".tla".length));

  const { version } = JSON.parse(readFileSync(TLA_TS, "utf8"));
  const inputs = [CACHE_FORMAT, version, process.version, args, stack ?? "", readFileSync(join(cwd, config), "utf8"), [...modules].sort(([a], [b]) => (a < b ? -1 : 1))];
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
};

// Whether a result says something about the modules, and so would be the
// same next time: the check finished and found no error (0), or found a
// property violated (12 for an invariant, 13 for a temporal one). Anything
// else (a crash, a full heap, a killed process, a module that doesn't parse)
// is run again.
const isFinal = ({ status, output }) =>
  /^Finished in /m.test(output) &&
  (status === 0 ? output.includes("No error has been found") : (status === 12 || status === 13) && /^Error: /m.test(output));

const readCached = (path) => {
  try {
    const result = JSON.parse(readFileSync(path, "utf8"));
    if (!isFinal(result)) return undefined;
    // The time of the last use, so that old entries can be told from ones in use.
    const now = new Date();
    utimesSync(path, now, now);
    return result;
  } catch {
    return undefined;
  }
};

// Written under another name first: several processes may share a cache.
const writeCached = (path, result) => {
  try {
    mkdirSync(dirname(path), { recursive: true });
    const partial = `${path}.${randomUUID()}.partial`;
    writeFileSync(partial, JSON.stringify(result));
    renameSync(partial, path);
  } catch (error) {
    console.error(`TLA_CACHE: can't write ${path}: ${error.message}`);
  }
};

// ---------------------------------------------------------------------------

// Runs the checker on `args` in `cwd`, and resolves to { status, output }:
// its exit code and its stdout and stderr together.
//
// stack: "large" gives a Node checker a 3000 KB stack (--stack-size=3000);
// "huge" runs it in a worker thread with a 1 GB stack. Neither applies to a
// checker that isn't a Node script, whose own options set its stack.
export const runChecker = async (args, { cwd, stack } = {}) => {
  const key = process.env.TLA_CACHE ? cacheKey(args, { cwd, stack }) : undefined;
  if (key === undefined) return spawnChecker(args, { cwd, stack });
  const path = join(process.env.TLA_CACHE, key.slice(0, 2), `${key}.json`);
  const cached = readCached(path);
  if (cached) return cached;
  const result = await spawnChecker(args, { cwd, stack });
  // The modules may have been edited during the run, which may then have read
  // other text than the key says.
  if (isFinal(result) && cacheKey(args, { cwd, stack }) === key) writeCached(path, result);
  return result;
};

const spawnChecker = (args, { cwd, stack }) =>
  new Promise((done) => {
    const { words, node } = checker();
    let file;
    let argv;
    if (node) {
      file = process.execPath;
      if (stack === "huge") argv = ["--input-type=module", "-e", BIG_STACK, words[0], ...args];
      else argv = [...(stack === "large" ? ["--stack-size=3000"] : []), words[0], ...args];
    } else {
      [file, ...argv] = [...words, ...args];
    }
    const child = spawn(file, argv, { cwd });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => done({ status: 127, output: output + `\nError: can't run the checker (${file}): ${error.message}\n` }));
    child.on("close", (status) => done({ status, output }));
  });
