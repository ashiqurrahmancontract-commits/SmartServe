"use client";

/**
 * Demo session provider (React context wrapper around `session-store`).
 *
 * All demo mutations live in browser memory + localStorage so the UI is fully
 * explorable. This is NOT connected to PostgreSQL or any backend service.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type { Batch, Ingredient, PoStatus, PurchaseOrder, StockMovement, StorageLocation, Supplier, SystemSettings, User, Role } from "./types";
import { useMounted } from "./use-mounted";
import {
  clearPersistedState,
  getPersistedState,
  getServerPersistedState,
  subscribeToPersistedState,
  writePersistedState,
} from "./persisted-store";
import type { LoginApiResponse } from "./api-client";
import {
  advanceBatchInList,
  INITIAL_STATE,
  nextId,
  type DemoState,
  type SessionApi,
} from "./session-store";

const SessionContext = createContext<SessionApi | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  /**
   * The persisted demo mutations, read through `useSyncExternalStore` so the
   * server-rendered markup always matches the first client render. Until
   * hydration completes, `persisted` is empty and the store shows the seeded
   * `INITIAL_STATE`; afterwards the persisted rows replace it.
   */
  const persisted = useSyncExternalStore<Partial<DemoState>>(
    subscribeToPersistedState,
    getPersistedState,
    getServerPersistedState,
  );

  /**
   * The live-mode JWT (FE-3). Held in memory only and intentionally NOT
   * persisted, so a page refresh requires signing in again rather than leaving
   * a bearer token sitting in localStorage.
   */
  const [accessToken, setAccessToken] = useState<string | null>(null);

  /**
   * The live session's own state.
   *
   * `persisted` is applied on top of the seed rather than merged into a
   * separate state variable: the store is seeded once, and every mutation
   * (demo or live) is applied on top of it.
   */
  const [overrides, setOverrides] = useState<Partial<DemoState>>({});

  const state = useMemo<DemoState>(
    () => ({ ...INITIAL_STATE, ...persisted, ...overrides }),
    [persisted, overrides],
  );

  /**
   * Whether the client has taken over. Persisting to localStorage must not
   * happen during server rendering, and it must not clobber the stored value
   * with the not-yet-hydrated seed.
   */
  const hydrated = useMounted();

  // Persist the current state once the client owns it. The write updates the
  // store's cached snapshot in step, so it does not produce a second
  // snapshot and cannot start a render loop.
  useEffect(() => {
    if (!hydrated) return;
    writePersistedState(state);
  }, [state, hydrated]);
  const currentUser = useMemo(
    () => state.users.find((u) => u.id === state.currentUserId) ?? null,
    [state.users, state.currentUserId],
  );

  /**
   * Applies a mutation to the store.
   *
   * The mutation is applied to the *effective* state (seed + persisted +
   * overrides) and the result is stored as the new override layer. Keeping the
   * override layer separate is what lets `useSyncExternalStore` re-read
   * localStorage during hydration without the mutation functions needing to
   * know about it.
   */
  const patch = useCallback(
    (fn: (prev: DemoState) => DemoState) =>
      setOverrides((prevOverrides) => {
        const effective: DemoState = { ...INITIAL_STATE, ...persisted, ...prevOverrides };
        return { ...prevOverrides, ...fn(effective) };
      }),
    [persisted],
  );

  const signIn = useCallback(
    (userId: string) => {
      patch((prev) => {
        const user = prev.users.find((u) => u.id === userId);
        if (!user || !user.isActive) return prev; // deactivated users can't log in
        return {
          ...prev,
          currentUserId: userId,
          users: prev.users.map((u) =>
            u.id === userId ? { ...u, lastLoginAt: new Date().toISOString() } : u,
          ),
        };
      });
    },
    [patch],
  );

  /**
   * Live sign-in (FE-3, FR-AUTH-1): adopts the identity and JWT returned by
   * AuthService. The token is held in memory only — deliberately NOT written to
   * localStorage, because a JWT in web storage is readable by any script
   * running on the origin.
   */
  const signInLive = useCallback(
    (result: LoginApiResponse) => {
      const apiUser = result.user;

      // A live identity may not exist in the seeded list yet, so upsert it:
      // the rest of the UI resolves display names by looking users up by id.
      const mapped: User = {
        id: apiUser.id,
        name: apiUser.name,
        email: apiUser.email,
        role: apiUser.role as Role,
        isActive: apiUser.isActive,
        lastLoginAt: apiUser.lastLoginAt ?? new Date().toISOString(),
        mustResetPassword: apiUser.mustResetPassword,
      };

      patch((prev) => {
        const exists = prev.users.some((u) => u.id === apiUser.id);
        return {
          ...prev,
          currentUserId: apiUser.id,
          users: exists
            ? prev.users.map((u) => (u.id === apiUser.id ? mapped : u))
            : [mapped, ...prev.users],
        };
      });

      setAccessToken(result.token);
    },
    [patch],
  );

  const signOut = useCallback(() => {
    setAccessToken(null);
    patch((prev) => ({ ...prev, currentUserId: null }));
  }, [patch]);

  /**
   * Replaces the store's data collections with what the services reported.
   *
   * Used by `useLiveHydration` to swap the seeded demo rows for real ones
   * after a live sign-in. The collections are replaced WHOLESALE — demo rows
   * never survive into a live session, so no screen can mix the two. The
   * signed-in user and the app settings are left untouched.
   */
  const replaceLiveState = useCallback(
    (live: Partial<DemoState>) =>
      setOverrides((prev) => ({
        ...prev,
        ...live,
      })),
    [],
  );

  /* ------------------------------------------------------ catalog */

  const addIngredient = useCallback(
    (ingredient: Ingredient) => patch((prev) => ({ ...prev, ingredients: [ingredient, ...prev.ingredients] })),
    [patch],
  );

  const updateIngredient = useCallback(
    (id: string, p: Partial<Ingredient>) =>
      patch((prev) => ({
        ...prev,
        ingredients: prev.ingredients.map((i) => (i.id === id ? { ...i, ...p } : i)),
      })),
    [patch],
  );

  const addSupplier = useCallback(
    (supplier: Supplier) => patch((prev) => ({ ...prev, suppliers: [supplier, ...prev.suppliers] })),
    [patch],
  );

  const updateSupplier = useCallback(
    (id: string, p: Partial<Supplier>) =>
      patch((prev) => ({
        ...prev,
        suppliers: prev.suppliers.map((s) => (s.id === id ? { ...s, ...p } : s)),
      })),
    [patch],
  );

  const addLocation = useCallback(
    (location: StorageLocation) => patch((prev) => ({ ...prev, locations: [location, ...prev.locations] })),
    [patch],
  );

  const updateLocation = useCallback(
    (id: string, p: Partial<StorageLocation>) =>
      patch((prev) => ({
        ...prev,
        locations: prev.locations.map((l) => (l.id === id ? { ...l, ...p } : l)),
      })),
    [patch],
  );

  /* ------------------------------------------------ stock movements */

  const recordMovement = useCallback(
    (movement: Omit<StockMovement, "id" | "performedAt">) => {
      patch((prev) => {
        const entry: StockMovement = {
          ...movement,
          id: nextId("mov"),
          performedAt: new Date().toISOString(),
        };
        // Consume/waste/adjust decrement the source batch (FR-BATCH-3).
        // Transfer legs are recorded without a quantity change because a
        // transfer relocates an existing batch rather than depleting stock.
        let batches = prev.batches;
        if (movement.batchId && movement.movementType !== "transfer") {
          const delta =
            movement.movementType === "adjust"
              ? movement.quantity
              : -Math.abs(movement.quantity);
          batches = advanceBatchInList(batches, movement.batchId, delta);
        }
        return { ...prev, movements: [entry, ...prev.movements], batches };
      });
    },
    [patch],
  );

  const receiveBatch = useCallback(
    (batch: Batch) => patch((prev) => ({ ...prev, batches: [batch, ...prev.batches] })),
    [patch],
  );

  /* ----------------------------------------------------- purchase orders */

  const addPurchaseOrder = useCallback(
    (po: PurchaseOrder) => patch((prev) => ({ ...prev, purchaseOrders: [po, ...prev.purchaseOrders] })),
    [patch],
  );

  const updatePurchaseOrder = useCallback(
    (id: string, p: Partial<PurchaseOrder>) =>
      patch((prev) => ({
        ...prev,
        purchaseOrders: prev.purchaseOrders.map((po) => (po.id === id ? { ...po, ...p } : po)),
      })),
    [patch],
  );

  const transitionPurchaseOrder = useCallback(
    (id: string, next: PoStatus, actorId: string) => {
      patch((prev) => ({
        ...prev,
        purchaseOrders: prev.purchaseOrders.map((po) => {
          if (po.id !== id) return po;
          const now = new Date().toISOString();
          if (next === "approved") return { ...po, status: next, approvedAt: now, approvedByUserId: actorId };
          if (next === "submitted") return { ...po, status: next, submittedAt: now };
          return { ...po, status: next };
        }),
      }));
    },
    [patch],
  );

  /* --------------------------------------------------------- alerts */

  const acknowledgeAlert = useCallback(
    (id: string, userId: string) =>
      patch((prev) => ({
        ...prev,
        alerts: prev.alerts.map((a) =>
          a.id === id ? { ...a, acknowledgedAt: new Date().toISOString(), acknowledgedByUserId: userId } : a,
        ),
      })),
    [patch],
  );

  /* ---------------------------------------------------------- users */

  const addUser = useCallback(
    (user: User) => patch((prev) => ({ ...prev, users: [user, ...prev.users] })),
    [patch],
  );

  const updateUser = useCallback(
    (id: string, p: Partial<User>) =>
      patch((prev) => ({ ...prev, users: prev.users.map((u) => (u.id === id ? { ...u, ...p } : u)) })),
    [patch],
  );

  const requestErasure = useCallback(
    (subjectUserId: string) =>
      patch((prev) => {
        const subject = prev.users.find((u) => u.id === subjectUserId);
        if (subject?.role === "owner") return prev; // FR-AUTH-9: single active owner
        return {
          ...prev,
          erasureRequests: [
            {
              id: nextId("ers"),
              subjectUserId,
              requestedAt: new Date().toISOString(),
              processedAt: null,
              status: "pending" as const,
              processedByUserId: null,
            },
            ...prev.erasureRequests,
          ],
          // FR-ERS-2: login is disabled immediately on request
          users: prev.users.map((u) => (u.id === subjectUserId ? { ...u, isActive: false } : u)),
        };
      }),
    [patch],
  );

  /* ------------------------------------------------------- settings */

  const updateSettings = useCallback(
    (p: Partial<SystemSettings>) =>
      patch((prev) => ({ ...prev, settings: { ...prev.settings, ...p } })),
    [patch],
  );

  const resetDemo = useCallback(() => {
    setOverrides({});
    clearPersistedState();
  }, []);

  const value = useMemo<SessionApi>(
    () => ({
      ...state,
      currentUser,
      role: (currentUser?.role ?? null) as Role | null,
      isAuthenticated: currentUser !== null,
      accessToken,
      signIn,
      signInLive,
      signOut,
      addIngredient,
      updateIngredient,
      addSupplier,
      updateSupplier,
      addLocation,
      updateLocation,
      defaultMovementType: "consume",
      recordMovement,
      receiveBatch,
      addPurchaseOrder,
      updatePurchaseOrder,
      transitionPurchaseOrder,
      acknowledgeAlert,
      addUser,
      updateUser,
      requestErasure,
      updateSettings,
      resetDemo,
      replaceLiveState,
    }),
    [
      state,
      currentUser,
      accessToken,
      signIn,
      signInLive,
      signOut,
      addIngredient,
      updateIngredient,
      addSupplier,
      updateSupplier,
      addLocation,
      updateLocation,
      recordMovement,
      receiveBatch,
      addPurchaseOrder,
      updatePurchaseOrder,
      transitionPurchaseOrder,
      acknowledgeAlert,
      addUser,
      updateUser,
      requestErasure,
      updateSettings,
      resetDemo,
      replaceLiveState,
    ],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>.");
  return ctx;
}