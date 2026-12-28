"use client";

/**
 * A stable "now" for date-window maths.
 *
 * ============================ WHY THIS EXISTS ============================
 * Several screens compute trailing windows — "stock expiring in the next 7
 * days", "waste over the last 30 days" — which need the current time.
 *
 * Reading the clock during render is impure: the value can differ between
 * two renders of the same tree, which breaks memoisation and makes React
 * complain. The usual workaround is to capture the clock in an effect:
 *
 *     const [nowMs, setNowMs] = useState(0);
 *     useEffect(() => setNowMs(Date.now()), []);
 *
 * but that calls `setState` from an effect body, which React flags
 * (`react-hooks/set-state-in-effect`) because it forces a cascading render.
 *
 * `useSyncExternalStore` gives the same guarantee without the extra render:
 *
 *   - the server snapshot is `null`, so the server renders the skeleton;
 *   - the client snapshot is a timestamp captured ONCE per page load and
 *     then reused, so every component that calls this hook during the same
 *     page load sees the SAME instant. That is what keeps the window maths
 *     stable across renders.
 *
 * The timestamp is cached at module scope rather than re-read on every
 * snapshot call, because `getSnapshot` must return a referentially stable
 * value or React will loop.
 *
 * =======================================================================
 */

import { useSyncExternalStore } from "react";

/**
 * The timestamp captured when the module first ran in a browser. Module scope
 * is per-page-load, so every hook instance on the page shares it.
 */
let capturedNowMs: number | null = null;

/** No external system to watch — the clock is read once and never changes. */
const subscribeToNothing = () => () => {};

/** The server has no clock worth reading; it renders the skeleton instead. */
const getServerSnapshot = () => null;

/** The browser: capture the clock once and return the same value forever. */
const getClientSnapshot = () => {
  if (capturedNowMs === null) capturedNowMs = Date.now();
  return capturedNowMs;
};

/**
 * Returns the page-load timestamp in milliseconds, or `null` during server
 * rendering and on the client's very first render.
 */
export function useClock(): number | null {
  return useSyncExternalStore(subscribeToNothing, getClientSnapshot, getServerSnapshot);
}
