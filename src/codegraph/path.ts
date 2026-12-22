/**
 * Breadth-first search for the fewest steps from `start` to a state accepted by `isTarget`, shared
 * by `CodeGraph.shortestPath` (state = node id) and the graph set's path (state = node id plus
 * whether it was reached by a crossing). States with the same `key` are visited once.
 *
 * @param start initial state.
 * @param key identity of a state for the visited set.
 * @param isTarget whether a state ends the search.
 * @param expand next states of a state, each with the step that reaches it, in walk order.
 * @returns the steps from `start` to the first target found (empty when `start` is a target), or
 *   `null` when no target is reachable.
 */
export function shortestSteps<S, T>(
  start: S,
  key: (state: S) => string,
  isTarget: (state: S) => boolean,
  expand: (state: S) => Iterable<{ state: S; step: T }>,
): T[] | null {
  const startKey = key(start);
  const prev = new Map<string, { from: string; step: T }>();
  const seen = new Set([startKey]);
  const queue: { state: S; key: string }[] = [{ state: start, key: startKey }];
  let reached: string | null = null;
  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (isTarget(cur.state)) {
      reached = cur.key;
      break;
    }
    for (const { state, step } of expand(cur.state)) {
      const next = key(state);
      if (seen.has(next)) continue;
      seen.add(next);
      prev.set(next, { from: cur.key, step });
      queue.push({ state, key: next });
    }
  }
  if (reached === null) return null;
  const steps: T[] = [];
  for (let walk = reached; walk !== startKey;) {
    const back = prev.get(walk)!;
    steps.unshift(back.step);
    walk = back.from;
  }
  return steps;
}
