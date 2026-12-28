# Working in this repository

The checks here are CPU-bound: `npm run check:specs` takes more than an hour of CPU time, and CI runs every check on every push. Some habits keep that affordable.

- **Check what you changed, not everything.** `npm run check:specs -- <name>` checks only the specs, modules and mutants whose name contains `<name>`. Leave the full run to CI, which spreads it over several machines, and don't run it locally at the same time as CI.
- **Finish editing before a long run.** A run reads the files as it goes, so an edit halfway through makes its result worthless. If you must keep working, run the check in a worktree of its own.
- **Commit before you regenerate conformance reports.** Each report names the kit's commit. `npm run conformance` stops if the kit, specs, fixtures or adapters have uncommitted changes. Regenerate once, after the last review fix, and only what the change affects: `npm run conformance -- <implementation> --area <area>`.
- **Keep the whole output.** Send a long run's output to a file (`> check.log 2>&1`) and read the file. Cutting it with `tail` means running it again for the line you needed.
- **Share the machine.** The scripts in `scripts/` run fewer checkers at once when other work keeps the CPUs busy. `CHECK_LANES=n` sets the number, and `TLA_WORKERS=n` does it for `kit execution`. When several agents share a machine, give each its part.
- **A timeout on a busy machine isn't a finding.** The kit gives an adapter 10 seconds for an answer. Rerun that one area when the machine is idle before you report it or look for a bug.
