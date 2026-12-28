"use client";

/**
 * Seeding state from a URL query parameter.
 *
 * ============================ WHY THIS EXISTS ============================
 * Several screens support deep links — `/batches?ingredient=<id>`,
 * `/movements?action=waste` — and need to copy the query parameter into
 * component state so the filter controls show it.
 *
 * The naive way is an effect:
 *
 *     useEffect(() => {
 *       const ing = searchParams.get("ingredient");
 *       if (ing) setIngredientFilter(ing);
 *     }, [searchParams]);
 *
 * but that calls `setState` synchronously inside an effect body, which React
 * flags (`react-hooks/set-state-in-effect`) because it causes a cascading
 * render — and it also runs one render too late, so the first paint shows the
 * unfiltered list.
 *
 * React's documented pattern for "reset state when an input changes" is to
 * ADJUST state during render: keep the previous input value in state, compare
 * it with the current one, and if they differ, update the state. React
 * re-runs the component immediately, before committing to the DOM, so there is
 * no flicker and no extra render pass.
 *
 * This hook encapsulates that pattern:
 *
 *     const [ingredientFilter, setIngredientFilter] = useUrlSeed(
 *       searchParams.get("ingredient"),
 *       "all",
 *     );
 *
 * The value is the effective filter: the URL value while the user has not
 * chosen something else, and the user's own choice afterwards.
 *
 * =======================================================================
 */

import { useState } from "react";

/**
 * A value that starts out taken from the URL and can be overridden by the
 * user until the URL changes again.
 *
 * `T` may include `null`, which is how a URL parameter that maps to "no
 * selection" is expressed.
 */
export function useUrlSeed<T extends string | null>(
  urlValue: string | null | undefined,
  fallback: T,
): [T, (value: T) => void] {
  // The URL value the current override was made against. It lives in state
  // rather than in a ref so that reading it during render is legal.
  const [seededFrom, setSeededFrom] = useState(urlValue);
  // The user's own choice, or null while they have not made one.
  const [override, setOverride] = useState<string | null>(null);

  if (seededFrom !== urlValue) {
    // The URL changed underneath us: the old override no longer applies.
    // React re-runs this component immediately, before committing to the
    // DOM, so there is no flicker and no extra render pass.
    setSeededFrom(urlValue);
    setOverride(null);
  }

  const effective = (override ?? urlValue ?? fallback) as T;

  /**
   * Records the user's choice. It is stored as an override rather than
   * written straight over the effective value, so that a later change to the
   * URL can reset it.
   */
  function choose(value: T) {
    setOverride(value);
  }

  return [effective, choose];
}
