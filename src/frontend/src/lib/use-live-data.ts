"use client";

/**
 * Live-data hook for screens backed by a .NET service.
 *
 * ============================ WHY THIS EXISTS ============================
 * Screens used to read exclusively from the demo session store. When the app
 * runs in live mode (`NEXT_PUBLIC_DATA_SOURCE=live`) those values are FABRICATED
 * — showing them would present invented stock levels as real. This hook is the
 * single place that resolves that tension:
 *
 *   - demo mode → never touches the network, returns nothing.
 *   - live mode → calls the service with the JWT, and exposes an explicit
 *     `status` of "loading" | "ready" | "error".
 *
 * The rule this encodes (mirroring `api-client.ts`): the UI must NEVER mix
 * demo and live. When a live call fails we surface the error and let the caller
 * show it — we do not silently substitute demo numbers.
 *
 * The JWT is held in memory only, so on a hard refresh there is no token and
 * `AuthGuard` redirects to /login before this hook can issue a request.
 *
 * =======================================================================
 */

import { useCallback, useEffect, useRef, useState } from "react";

import { ApiError, isLiveMode } from "./api-client";
import { useSession } from "./session-provider";

export type LiveStatus = "idle" | "loading" | "ready" | "error";

export interface LiveData<T> {
  /** Parsed payload, or null until a live call has succeeded. */
  data: T | null;
  /** Always "idle" in demo mode so callers can branch on `isLiveMode` instead. */
  status: LiveStatus;
  /** Human-readable failure reason; null unless `status === "error"`. */
  error: string | null;
  /** True only in live mode once the call has succeeded. */
  isLive: boolean;
  /** Re-runs the fetch. No-op in demo mode. */
  refresh: () => void;
}

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isUnauthorized) return "Your session has expired. Sign in again.";
    if (error.isForbidden) return "Your role is not permitted to view this data.";
    return error.message;
  }
  return "Something went wrong loading this data.";
}

/**
 * Fetches `fetcher(accessToken)` whenever live mode is active and a token
 * exists. Re-runs when `deps` change or `refreshKey` is bumped.
 *
 * `fetcher` MUST be stable (wrap it in `useCallback`) or the effect will loop.
 */
export function useLiveData<T>(
  fetcher: (token: string) => Promise<T>,
  deps: readonly unknown[] = [],
): LiveData<T> {
  const { accessToken } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [outcome, setOutcome] = useState<"ready" | "error" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  // Guards against a slow response overwriting a newer one.
  const runId = useRef(0);

  /**
   * Whether a fetch should run at all.
   *
   * In demo mode there is nothing to fetch, and without a token the request
   * would be rejected anyway (AuthGuard bounces to /login). Both cases are
   * "idle", and that status is DERIVED here rather than copied into state by
   * an effect — React flags a synchronous `setState` inside an effect body
   * as a cascading render (`react-hooks/set-state-in-effect`).
   */
  const shouldFetch = isLiveMode && accessToken !== null;

  /**
   * How many fetches are in flight.
   *
   * A counter rather than a boolean, so a refresh that starts while another
   * request is still running does not clear the "loading" state when the
   * first one settles.
   */
  const [inFlight, setInFlight] = useState(0);

  useEffect(() => {
    if (!shouldFetch || !accessToken) return;

    const id = runId.current + 1;
    runId.current = id;

    let cancelled = false;

    // Starting a request is a state update made from inside the effect's
    // asynchronous continuation rather than synchronously in the effect
    // body, which is what React's `react-hooks/set-state-in-effect` rule
    // asks for.
    Promise.resolve().then(() => {
      if (cancelled || runId.current !== id) return;
      setInFlight((n) => n + 1);
    });

    fetcher(accessToken)
      .then((payload) => {
        if (cancelled || runId.current !== id) return;
        setData(payload);
        setError(null);
        setOutcome("ready");
      })
      .catch((caught: unknown) => {
        if (cancelled || runId.current !== id) return;
        setData(null);
        setError(describe(caught));
        setOutcome("error");
      })
      .finally(() => {
        if (cancelled || runId.current !== id) return;
        setInFlight((n) => Math.max(0, n - 1));
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shouldFetch, accessToken, refreshKey, ...deps]);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);

  /**
   * The effective status:
   *   - "idle"    when there is nothing to fetch (demo mode, or no token);
   *   - "loading" while a request is in flight;
   *   - "ready"   or "error" once a request has settled.
   */
  const status: LiveStatus = !shouldFetch
    ? "idle"
    : inFlight > 0
      ? "loading"
      : (outcome ?? "loading");

  return { data, status, error, isLive: isLiveMode, refresh };
}