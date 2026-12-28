"use client";

/**
 * Hydration-safe "has the client taken over yet?" flag.
 *
 * ============================ WHY THIS EXISTS ============================
 * Several screens render a skeleton until they know the client has mounted.
 * The reason is hydration safety, not data loading: the server renders a
 * skeleton, and if the client rendered the real content immediately, the
 * two markups would differ and React would report a hydration mismatch.
 *
 * The naive way to express this is a state flag flipped by an effect:
 *
 *     const [mounted, setMounted] = useState(false);
 *     useEffect(() => setMounted(true), []);
 *
 * That works, but it calls `setState` synchronously inside an effect body,
 * which schedules a second render pass for every screen that uses it. React
 * flags this pattern (`react-hooks/set-state-in-effect`) because it causes
 * cascading renders.
 *
 * `useSyncExternalStore` expresses the same thing without the extra render:
 * the "external store" is simply whether the client has hydrated.
 *
 *   - the server snapshot is `false`, so the server always renders the
 *     skeleton and the client's first render must match it;
 *   - the client snapshot is `true` as soon as the code runs in a browser,
 *     so React re-renders once with the real content after hydration;
 *   - React performs that re-render itself, so no `setState` is called from
 *     an effect body.
 *
 * The `subscribe` callback is a no-op: there is no external system to
 * listen to, and React only requires it to be stable and to return a
 * cleanup function.
 *
 * =======================================================================
 */

import { useSyncExternalStore } from "react";

/** No-op subscription — there is no external source to watch. */
const subscribeToNothing = () => () => {};

/** Server rendering: never mounted, so always render the skeleton. */
const getServerSnapshot = () => false;

/** Browser: mounted, because the code is only ever evaluated in a browser. */
const getClientSnapshot = () => true;

/**
 * Returns `false` during server rendering and on the client's very first
 * render, then `true` from the first post-hydration render onwards.
 *
 * Use it to gate markup that depends on client-only state (localStorage,
 * persisted settings, `window`), never to gate actual data fetching.
 */
export function useMounted(): boolean {
  return useSyncExternalStore(subscribeToNothing, getClientSnapshot, getServerSnapshot);
}
