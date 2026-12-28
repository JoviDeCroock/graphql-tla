// kit/checker.mjs: TLA_CHECKER and --checker choose the model checker, and
// runChecker runs it.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cacheKey, checker, runChecker, splitCommand } from "./checker.mjs";

const module = fileURLToPath(new URL("./checker.mjs", import.meta.url));

// A checker that records its arguments and prints them.
const fake = (dir) => {
  const script = join(dir, "fake-checker.mjs");
  writeFileSync(
    script,
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(join(dir, "args.json"))}, JSON.stringify(process.argv.slice(2)));
console.log("<<\\"fake\\", " + process.argv.length + ">>");
process.exit(0);
`,
  );
  return script;
};

const withEnv = async (value, body) => {
  const old = process.env.TLA_CHECKER;
  if (value === undefined) delete process.env.TLA_CHECKER;
  else process.env.TLA_CHECKER = value;
  try {
    return await body();
  } finally {
    if (old === undefined) delete process.env.TLA_CHECKER;
    else process.env.TLA_CHECKER = old;
  }
};

test("splitCommand splits on whitespace, with quotes and backslashes grouping", () => {
  assert.deepEqual(splitCommand("java -cp tla2tools.jar tlc2.TLC"), ["java", "-cp", "tla2tools.jar", "tlc2.TLC"]);
  assert.deepEqual(splitCommand(`  a  "b c" 'd "e"' f\\ g "" `), ["a", "b c", 'd "e"', "f g", ""]);
  assert.deepEqual(splitCommand(`"a \\" b"`), ['a " b']);
  assert.throws(() => splitCommand(`a "b`), /unclosed/);
});

test("without TLA_CHECKER, the checker is the bundled tla-ts CLI, run with Node", () =>
  withEnv(undefined, () => {
    const c = checker();
    assert.equal(c.node, true);
    assert.match(c.words[0], /tla-ts[\\/]dist[\\/]cli\.js$/);
  }));

test("a .mjs checker runs with this Node, other commands as executables", () =>
  withEnv(undefined, async () => {
    const dir = mkdtempSync(join(tmpdir(), "graphql-tla-checker-"));
    try {
      const script = fake(dir);
      await withEnv(script, async () => {
        assert.equal(checker().node, true);
        const { status, output } = await runChecker(["-workers", "1", "M.tla"], { cwd: dir, stack: "large" });
        assert.equal(status, 0);
        assert.match(output, /"fake"/);
        assert.deepEqual(JSON.parse(readFileSync(join(dir, "args.json"), "utf8")), ["-workers", "1", "M.tla"]);
      });
      await withEnv(`"${process.execPath}" "${script}" --extra`, async () => {
        assert.equal(checker().node, false);
        const { status } = await runChecker(["-config", "M.cfg", "M.tla"], { cwd: dir, stack: "huge" });
        assert.equal(status, 0);
        assert.deepEqual(JSON.parse(readFileSync(join(dir, "args.json"), "utf8")), ["--extra", "-config", "M.cfg", "M.tla"]);
      });
      await withEnv("graphql-tla-no-such-checker", async () => {
        const { status, output } = await runChecker(["M.tla"], { cwd: dir });
        assert.equal(status, 127);
        assert.match(output, /^Error: can't run the checker/m);
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }));

test("--checker is taken out of argv and passed on as TLA_CHECKER", () => {
  const dir = mkdtempSync(join(tmpdir(), "graphql-tla-checker-"));
  try {
    // A script, as the CLI and scripts/ are, so argv[1] is its path.
    const probe = join(dir, "probe.mjs");
    writeFileSync(probe, `await import(${JSON.stringify(module)}); console.log(JSON.stringify([process.argv.slice(2), process.env.TLA_CHECKER ?? null]));\n`);
    const run = (...args) => {
      const env = { ...process.env };
      delete env.TLA_CHECKER;
      const r = spawnSync(process.execPath, [probe, ...args], { encoding: "utf8", env });
      assert.equal(r.status, 0, r.stderr);
      return JSON.parse(r.stdout);
    };
    assert.deepEqual(run("run", "--checker", "tlc --x", "--strict"), [["run", "--strict"], "tlc --x"]);
    assert.deepEqual(run("--checker=my-checker", "a"), [["a"], "my-checker"]);
    assert.deepEqual(run("a", "b"), [["a", "b"], null]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Two modules and a config, with a counter `Main` steps to `limit` and an
// invariant that a limit over 3 violates.
const counter = (dir, limit) => {
  writeFileSync(join(dir, "Limit.tla"), `---- MODULE Limit ----\nMax == ${limit}\n====\n`);
  writeFileSync(join(dir, "Unrelated.tla"), "---- MODULE Unrelated ----\n====\n");
  writeFileSync(
    join(dir, "Main.tla"),
    "---- MODULE Main ----\nEXTENDS Integers, Limit\nVARIABLE n\nInit == n = 0\nNext == n' = IF n < Max THEN n + 1 ELSE n\nSmall == n <= 3\n====\n",
  );
  writeFileSync(join(dir, "Main.cfg"), "INIT Init\nNEXT Next\nINVARIANT Small\n");
};
const withCache = async (use) => {
  const dir = mkdtempSync(join(tmpdir(), "graphql-tla-checker-"));
  const cache = mkdtempSync(join(tmpdir(), "graphql-tla-cache-"));
  const old = process.env.TLA_CACHE;
  process.env.TLA_CACHE = cache;
  const entries = () => readdirSync(cache, { recursive: true }).filter((f) => f.endsWith(".json")).sort();
  try {
    await withEnv(undefined, () => use({ dir, cache, entries, run: () => runChecker(["-workers", "1", "Main.tla"], { cwd: dir }) }));
  } finally {
    if (old === undefined) delete process.env.TLA_CACHE;
    else process.env.TLA_CACHE = old;
    rmSync(dir, { recursive: true, force: true });
    rmSync(cache, { recursive: true, force: true });
  }
};

test("TLA_CACHE keeps passes and violations, and answers the same run from them", () =>
  withCache(async ({ dir, cache, entries, run }) => {
    for (const [limit, status] of [[2, 0], [5, 12]]) {
      counter(dir, limit);
      const before = entries();
      const first = await run();
      assert.equal(first.status, status, first.output);
      const [added] = entries().filter((e) => !before.includes(e));
      assert.ok(added, "the result is kept");
      // Marks the entry, to see that the second answer comes from it.
      const path = join(cache, added);
      writeFileSync(path, JSON.stringify({ ...first, output: `${first.output}from the cache` }));
      const second = await run();
      assert.equal(second.status, status);
      assert.match(second.output, /from the cache$/);
    }
  }));

test("TLA_CACHE runs again when a reachable module, the config, the arguments or the stack change, and not for others", () =>
  withCache(async ({ dir }) => {
    counter(dir, 2);
    const args = ["-workers", "1", "Main.tla"];
    const key = cacheKey(args, { cwd: dir });
    assert.match(key, /^[0-9a-f]{64}$/);
    writeFileSync(join(dir, "Unrelated.tla"), "---- MODULE Unrelated ----\nX == 1\n====\n");
    assert.equal(cacheKey(args, { cwd: dir }), key);
    assert.notEqual(cacheKey(args, { cwd: dir, stack: "large" }), key);
    assert.notEqual(cacheKey(["-workers", "2", "Main.tla"], { cwd: dir }), key);
    writeFileSync(join(dir, "Limit.tla"), "---- MODULE Limit ----\nMax == 3\n====\n");
    const edited = cacheKey(args, { cwd: dir });
    assert.notEqual(edited, key);
    writeFileSync(join(dir, "Main.cfg"), "INIT Init\nNEXT Next\n");
    assert.notEqual(cacheKey(args, { cwd: dir }), edited);
    // A module outside cwd loads modules this doesn't read.
    assert.equal(cacheKey(["-config", join(dir, "Main.cfg"), "./Main.tla"], { cwd: dir }), undefined);
  }));

test("TLA_CACHE keeps nothing of a run that failed, was edited under, or used another checker", () =>
  withCache(async ({ dir, entries, run }) => {
    counter(dir, 2);
    writeFileSync(join(dir, "Limit.tla"), "---- MODULE Limit ----\nMax ==\n====\n");
    assert.notEqual((await run()).status, 0);
    assert.deepEqual(entries(), []);
    counter(dir, 2);
    const running = run();
    writeFileSync(join(dir, "Limit.tla"), "---- MODULE Limit ----\nMax == 1\n====\n");
    await running;
    assert.deepEqual(entries(), []);
    await withEnv(fake(dir), async () => {
      assert.equal(cacheKey(["Main.tla"], { cwd: dir }), undefined);
      await run();
    });
    assert.deepEqual(entries(), []);
  }));
