// graphql-tla run validate: asks the adapter whether each graded vector's
// document is valid against its schema, then checks the answers
// (check.mjs). Vectors that need a capability the adapter lacks aren't
// asked. Vectors the spec doesn't settle aren't graded; those with
// `readings` are asked, and the reading each answer follows is recorded.
// An `error` answer is a crash on that vector. docs/kit/validate.md
// describes the request, the result and the verdicts.
//
// The fragment arguments proposal has vectors of its own, asked only of an
// adapter that claims `fragment-arguments` and graded under an INFO check
// (fragment-arguments.mjs): nothing above changes for them.

import { answerOrCrash } from "../areas.mjs";
import { foldControls, runVerdict, transportControls, withProposal } from "../fragment-arguments.mjs";
import { check, gradedVectors, loadVectors } from "./check.mjs";
import { run as runFragmentArguments } from "./fragment-arguments.mjs";

export const run = async ({ adapter, strict, log = console.log }) => {
  const data = loadVectors();
  const capabilities = [...adapter.capabilities];
  const { graded, informational, skipped } = gradedVectors(data, capabilities);
  const started = Date.now();
  const ask = (vector) => answerOrCrash(adapter, "validate", { schema: data.schemas[vector.schema], document: vector.document });
  const answers = [];
  for (const vector of graded) answers.push(await ask(vector));
  // Unspecified vectors with readings: asked, and only recorded.
  const recorded = [];
  for (const vector of informational) recorded.push({ vector, answer: await ask(vector) });
  log(`  asked ${answers.length + recorded.length} questions in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  const base = check(data, graded, answers, { strict, log, implementation: adapter.name, capabilities, skipped, informational: recorded });
  // The fragment arguments proposal's vectors, which never change the
  // verdict above (an INFO check), and the controls on them.
  const proposal = await runFragmentArguments({ adapter, log });
  const fold = foldControls([...base.report.checks, proposal.check], proposal.test.grades);
  const transport = await transportControls();
  const problems = [...proposal.test.problems, ...fold.problems, ...transport.problems];
  const more = proposal.test.controls + fold.controls + transport.controls;
  for (const p of problems) log(`✗ self-test: ${p}`);
  if (problems.length === 0) log(`✓ and all ${more} negative controls on the fragment arguments vectors`);
  const selfTestOk = base.selfTestOk && problems.length === 0;
  const report = withProposal({ ...base.report, checkerSelfTest: selfTestOk ? `passed (${base.controls + more} negative controls)` : "failed" }, proposal);
  // An answer to a proposal vector that isn't {"valid": true|false} is the
  // adapter's problem, like any other. base.ok already holds the area's
  // own self-test.
  return { ok: runVerdict({ base: base.ok, proposal, selfTestOk: problems.length === 0 }), report };
};
