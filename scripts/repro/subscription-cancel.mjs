// Run with Node 22+ after npm ci: node scripts/repro/subscription-cancel.mjs
// The kit's "cancelled while an event executes" scenario, without an adapter.

import { buildSchema, parse, subscribe, version } from "graphql17";

const schema = buildSchema(`
  type Query { ok: Boolean }
  type Subscription { tick: Int! }
`);
const started = Promise.withResolvers();
const resume = Promise.withResolvers();
const cancelled = Promise.withResolvers();

async function* ticks() {
  try {
    yield 1;
    yield 2;
  } finally {
    console.log("source cancelled");
    cancelled.resolve();
  }
}

console.log(`graphql-js ${version}`);
const stream = await subscribe({
  schema,
  document: parse("subscription { tick }"),
  subscribeFieldResolver: ticks,
  fieldResolver: async (tick) => {
    if (tick === 2) {
      console.log("resolver for tick 2 paused");
      started.resolve();
      await resume.promise;
    }
    return tick;
  },
});
if (stream.errors) throw stream.errors[0];

const read = async () => {
  const { done, value } = await stream.next();
  if (value?.errors) throw value.errors[0];
  console.log(done ? "next() returned done" : `next() returned tick ${value.data.tick}`);
};

await read();
const pending = read();
await started.promise;
console.log("client calls return()");
// Observe both promises as they settle. Awaiting return() here would block
// the resolver that graphql-js is waiting for.
const closing = stream.return().then(() => console.log("return() resolved"));
await cancelled.promise;
console.log("resolver for tick 2 resumes");
resume.resolve();
await Promise.all([pending, closing]);
