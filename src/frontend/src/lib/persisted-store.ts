"use client";

/**
 * The persisted demo-session store.
 *
 * ============================ WHY THIS EXISTS ============================
 * In demo mode the session lives in browser memory and is mirrored to
 * `localStorage` so a refresh does not lose the user's demo changes.
 *
 * The read path has to be hydration-safe: the server has no localStorage, so
 * it must render the seeded state, and the client's first render must match
 * it exactly. React's `useSyncExternalStore` is the tool for that — the
 * server snapshot and the client snapshot are supplied separately, and React
 * reconciles them during hydration without an effect.
 *
 * The subtlety is that `getSnapshot` MUST return a referentially stable
 * value. Handing React a freshly parsed object on every call makes it
 * re-render forever — the "Maximum update depth exceeded" error. So the
 * parsed snapshot is cached and only replaced when the stored string
 * actually changes.
 *
 * The write path must not feed back into the read path: writing the state
 * to localStorage changes the stored string, which would produce a new
 * snapshot, which would produce a new state, which would write again. The
 * `write` function below updates the cache directly, so the string React
 * sees and the snapshot React holds stay in step and the loop cannot start.
 *
 * =======================================================================
 */

import { STORAGE_KEY, type DemoState } from "./session-store";

/** The cached snapshot and the raw string it was parsed from. */
let cachedRaw: string | null = null;
let cachedSnapshot: Partial<DemoState> = {};

/** Listeners notified when the stored state changes. */
const listeners = new Set<() => void>();

/** Notifies React that the snapshot changed. */
function notify() {
  for (const listener of listeners) listener();
}

/**
 * Subscribes to changes to the persisted session.
 *
 * The browser's `storage` event covers changes made in OTHER tabs. Changes
 * made in this tab are announced by `write` below.
 */
export function subscribeToPersistedState(onChange: () => void): () => void {
  listeners.add(onChange);

  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener("storage", onStorage);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * The server has no localStorage, so it always sees an empty snapshot.
 * It is a constant so that its identity is stable across renders.
 */
export function getServerPersistedState(): Partial<DemoState> {
  return EMPTY_SNAPSHOT;
}

const EMPTY_SNAPSHOT: Partial<DemoState> = {};

/**
 * The current persisted state.
 *
 * Returns the SAME object until the stored string actually changes, so
 * `useSyncExternalStore` sees a stable snapshot.
 */
export function getPersistedState(): Partial<DemoState> {
  if (typeof window === "undefined") return cachedSnapshot;

  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // Storage unavailable (private browsing) — keep the last good snapshot.
    return cachedSnapshot;
  }

  if (raw === cachedRaw) return cachedSnapshot;
  cachedRaw = raw;

  if (!raw) {
    cachedSnapshot = EMPTY_SNAPSHOT;
    return cachedSnapshot;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<DemoState>;
    cachedSnapshot = typeof parsed.currentUserId === "undefined" ? EMPTY_SNAPSHOT : parsed;
  } catch {
    cachedSnapshot = EMPTY_SNAPSHOT;
  }
  return cachedSnapshot;
}

/**
 * Writes the state to localStorage and updates the cached snapshot so that
 * the next `getPersistedState()` call returns the value just written.
 *
 * This is what breaks the read/write feedback loop: the snapshot React
 * holds and the string in localStorage move together, so no second snapshot
 * is produced and no second render is triggered.
 */
export function writePersistedState(state: DemoState): void {
  if (typeof window === "undefined") return;

  let raw: string;
  try {
    raw = JSON.stringify(state);
    window.localStorage.setItem(STORAGE_KEY, raw);
  } catch {
    // Storage unavailable (private browsing / quota) — stay in memory.
    return;
  }

  if (raw === cachedRaw) return;
  cachedRaw = raw;
  cachedSnapshot = state;
  notify();
}

/** Removes the persisted session and resets the cache. */
export function clearPersistedState(): void {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage unavailable — nothing to clear.
    }
  }
  cachedRaw = null;
  cachedSnapshot = EMPTY_SNAPSHOT;
  notify();
}
