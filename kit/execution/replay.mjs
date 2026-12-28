// What two runs of one fixture with the same choices must agree on, for an
// adapter that reports `idle` (kit/cli.mjs replays a few runs of each
// fixture to check that claim).

const pathOf = (error) => JSON.stringify(error?.path ?? null);
const errorPaths = (errors) => (Array.isArray(errors) ? errors.map(pathOf).sort() : []);
const listOf = (value) => (Array.isArray(value) ? value : []);

// What scheduling decides: the trace, data, error paths, and for an
// incremental stream where each result arrived and what it holds. Error
// messages, order and extensions may legitimately differ, and so may the
// ids of an incremental stream: an id is only unique "across the entire
// incremental stream response", so an implementation may count on from one
// execution to the next. An id is read as the number of its notice.
export const replayView = (run) => {
  const ids = new Map();
  const idOf = (id) => {
    if (!ids.has(id)) ids.set(id, ids.size);
    return ids.get(id);
  };
  // The entries of a notice or result are an unordered map; the data in it
  // isn't ("keyOrder"), and keeps its order.
  const entry = ({ id, errors, extensions: _, ...rest } = {}) => [
    idOf(id),
    Object.entries(rest).sort(([a], [b]) => (a < b ? -1 : 1)),
    errors === undefined ? null : errorPaths(errors),
  ];
  const notices = (result) => ["pending", "incremental", "completed"].map((key) => listOf(result?.[key]).map((e) => entry(e ?? undefined)));
  return JSON.stringify([
    run.trace,
    run.streamError !== undefined,
    run.noResponse !== undefined,
    run.response?.data,
    errorPaths(run.response?.errors),
    run.incremental
      ? [
          run.incremental.at,
          run.incremental.ended,
          notices(run.response),
          run.response?.hasNext,
          run.incremental.updates.map((u) => [u.at, notices(u.response), u.response?.hasNext]),
        ]
      : null,
  ]);
};
