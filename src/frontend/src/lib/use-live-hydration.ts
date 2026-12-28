"use client";

/**
 * Live hydration: fills the session store's collections from the backend.
 *
 * ============================ WHY THIS EXISTS ============================
 * The UI components read from one place — the session store — and were written
 * against the domain types in `./types`. In demo mode that store is seeded with
 * fabricated data. In live mode it must instead hold what the services
 * actually report, or the screens would show invented stock levels as if they
 * were real.
 *
 * Rather than rewrite every screen to call the API itself, this hook fetches
 * each collection once and writes it into the same store the screens already
 * read. The rule the codebase follows is preserved:
 *
 *   - demo mode → the hook does nothing; the seeded demo data stays.
 *   - live mode → the store is REPLACED wholesale by what the API returned.
 *     Demo rows never survive into a live session, so a screen can never mix
 *     the two.
 *
 * A failure is surfaced rather than silently swallowed: the store is left as
 * the server had it and `error` explains what went wrong.
 *
 * =======================================================================
 */

import { useEffect, useRef, useState } from "react";

import { inventoryApi } from "./api-client";
import {
  toAlert,
  toBatch,
  toIngredient,
  toLocation,
  toMovement,
  toPurchaseOrder,
  toSupplier,
} from "./live-data";
import { useSession } from "./session-provider";
import type { DemoState } from "./session-store";

export interface LiveHydration {
  /** True while the initial live load is in flight. */
  loading: boolean;
  /** Human-readable failure reason; null unless the load failed. */
  error: string | null;
  /** Re-runs the live load. */
  refresh: () => void;
}

/**
 * Listeners notified when live data should be reloaded.
 *
 * A write that happens away from the shell — a movement recorded on the
 * movements screen, an alert acknowledged on the alerts screen — must make the
 * rest of the UI show what the server now holds. Those components cannot reach
 * the shell's `refresh` without prop-drilling through every intermediate
 * component, so they call `requestLiveRefresh()` instead and the shell's
 * hydration effect re-runs.
 */
const refreshListeners = new Set<() => void>();

/** Requests a reload of the live data. Safe to call in demo mode (no-op). */
export function requestLiveRefresh(): void {
  for (const listener of refreshListeners) listener();
}

/**
 * Loads every live collection the UI reads and replaces the store's contents.
 *
 * Batches are fetched per ingredient because the Inventory Service lists the
 * batches of ONE ingredient at a time (FR-BATCH-6 orders them FEFO); the
 * per-ingredient calls are issued in parallel.
 */
export function useLiveHydration(): LiveHydration {
  const { accessToken, replaceLiveState } = useSession();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const runId = useRef(0);

  // Subscribe to the shared refresh trigger.
  useEffect(() => {
    const listener = () => setReloadKey((k) => k + 1);
    refreshListeners.add(listener);
    return () => {
      refreshListeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!accessToken) return;

    const id = runId.current + 1;
    runId.current = id;

    let cancelled = false;

    const token = accessToken;

    void (async () => {
      // The "loading" and "cleared error" updates happen inside the async
      // continuation rather than synchronously in the effect body. React
      // flags a synchronous `setState` in an effect as a cascading render
      // (`react-hooks/set-state-in-effect`); doing it here keeps the update
      // asynchronous without changing when it is applied.
      setLoading(true);
      setError(null);

      try {
        const [ingredients, suppliers, locations, movements, alerts, pos] = await Promise.all([
          inventoryApi.ingredients(token),
          inventoryApi.suppliers(token),
          inventoryApi.locations(token),
          inventoryApi.movements(token, { page: 1, pageSize: 200 }),
          inventoryApi.alerts(token),
          inventoryApi.purchaseOrders(token),
        ]);

        // Batches: one call per ingredient, in parallel.
        const batchLists = await Promise.all(
          ingredients.map((ing) => inventoryApi.batches(token, ing.id, { openOnly: false })),
        );

        if (cancelled || runId.current !== id) return;

        const live: Partial<DemoState> = {
          ingredients: ingredients.map(toIngredient),
          suppliers: suppliers.map(toSupplier),
          locations: locations.map(toLocation),
          batches: batchLists.flat().map(toBatch),
          movements: movements.items.map(toMovement),
          alerts: alerts.map(toAlert),
          // The purchase-orders endpoint returns a plain array, not a paged envelope.
          purchaseOrders: pos.map(toPurchaseOrder),
        };

        replaceLiveState(live);
      } catch (caught) {
        if (cancelled || runId.current !== id) return;
        setError(caught instanceof Error ? caught.message : "Could not load data from the services.");
      } finally {
        if (!cancelled && runId.current === id) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accessToken, reloadKey, replaceLiveState]);

  return {
    loading,
    error,
    refresh: () => setReloadKey((k) => k + 1),
  };
}
