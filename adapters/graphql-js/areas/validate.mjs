// The validate area (docs/kit/validate.md): whether a document is valid
// against a schema, by graphql-js's validate() with its default rules.
//
// Every vector's schema builds and every document parses, so a failure
// there is the adapter's, and throws. graphql-js 16 can also throw from
// inside validate() itself (a subscription with @skip(if: $v) at its root).
// That is a crash, not a rejection, so it propagates: the adapter answers
// `error`, and the kit records a crash (docs/kit/validate.md).
//
// A custom scalar that buildSchema makes from SDL has no parser of its own
// and accepts every literal: the custom-scalar-literals capability.
//
// A request with `fragmentArguments` holds a document of the fragment
// arguments proposal (graphql-spec#1081), which graphql-js 17 parses with
// experimentalFragmentArguments; its default rules then know fragment
// variables and spread arguments. Only an adapter that claims
// `fragment-arguments` gets such a request (adapter.mjs: graphql-js 17).

export const capabilities = ["custom-scalar-literals"];

// Built schemas, by graphql-js module and SDL text: the vectors share a few.
const built = new WeakMap();

const schemaFor = (graphql, sdl) => {
  let cache = built.get(graphql);
  if (!cache) built.set(graphql, (cache = new Map()));
  if (!cache.has(sdl)) {
    const schema = graphql.buildSchema(sdl);
    graphql.assertValidSchema(schema);
    cache.set(sdl, schema);
  }
  return cache.get(sdl);
};

export default (graphql, request) => {
  const schema = schemaFor(graphql, request.schema);
  const document = graphql.parse(request.document, request.fragmentArguments ? { experimentalFragmentArguments: true } : undefined);
  const errors = graphql.validate(schema, document);
  return {
    valid: errors.length === 0,
    errors: errors.map((e) => ({ message: e.message, ...(e.locations ? { locations: e.locations } : {}) })),
  };
};
