// How many model checkers a script runs at once.
//
// CHECK_LANES in the environment decides, if it is set. Otherwise it is the
// script's own number, on CI and on an idle machine. On a machine that is
// busy with something else (another checkout's check, another agent's), it is
// the number of CPUs that are idle now, and at least 2: more would only take
// turns with that work, and slow both until runs with a time limit miss it.

import { availableParallelism, cpus } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

const CPUS = availableParallelism();

const times = () =>
  cpus().reduce(
    (sum, { times: t }) => ({ idle: sum.idle + t.idle, all: sum.all + t.user + t.nice + t.sys + t.idle + t.irq }),
    { idle: 0, all: 0 },
  );

// The number of CPUs that did nothing during the last `ms`. The load average
// would still count a check that has just ended.
const idleCpus = async (ms = 500) => {
  const before = times();
  await sleep(ms);
  const after = times();
  const all = after.all - before.all;
  return all > 0 ? (CPUS * (after.idle - before.idle)) / all : CPUS;
};

// `usual` is the script's own number, given the number of CPUs.
export const chooseLanes = (usual, { env = process.env, idle, count = CPUS } = {}) => {
  const most = Math.max(1, Math.floor(usual(count)));
  const set = Number(env.CHECK_LANES);
  if (Number.isInteger(set) && set > 0) return set;
  if (env.CI || idle === undefined) return most;
  return Math.min(most, Math.max(2, Math.round(idle)));
};

const idle = process.env.CI || process.env.CHECK_LANES ? undefined : await idleCpus();
let said = false;

export const lanes = (usual) => {
  const chosen = chooseLanes(usual, { idle });
  const most = chooseLanes(usual, { env: {} });
  if (!process.env.CHECK_LANES && chosen < most && !said) {
    said = true;
    console.error(`  this machine is busy (${idle.toFixed(1)} of ${CPUS} CPUs idle): ${chosen} checkers at once instead of ${most}; CHECK_LANES=n overrides`);
  }
  return chosen;
};
