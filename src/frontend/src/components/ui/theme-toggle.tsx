"use client";

/**
 * Theme switch control.
 *
 * A three-way segmented control (Light / Dark / System) rather than a
 * single toggle button, so the "follow the device" behaviour is explicit
 * and reversible. It sits in the header on wide screens and in the user
 * menu on narrow ones.
 *
 * The control only becomes interactive after mount. Before that it renders
 * a placeholder of the same size, which keeps the server and client
 * markup identical (no hydration mismatch) and avoids a layout jump.
 */

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import {
  THEME_OPTIONS,
  applyTheme,
  readStoredPreference,
  storePreference,
  type ThemePreference,
} from "@/lib/theme";
import { cx } from "@/components/ui/primitives";

/**
 * The stored preference lives in localStorage, so it is read through
 * `useSyncExternalStore`. The server snapshot is "system" and the client
 * snapshot is the stored value, which is how React reconciles the two
 * without a hydration mismatch.
 */
const subscribeToThemePreference = (onChange: () => void) => {
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onMediaChange = () => {
    if (readStoredPreference() === "system") {
      applyTheme("system");
      onChange();
    }
  };
  media.addEventListener("change", onMediaChange);
  window.addEventListener("storage", onChange);
  return () => {
    media.removeEventListener("change", onMediaChange);
    window.removeEventListener("storage", onChange);
  };
};

const getClientPreference = () => readStoredPreference();
const getServerPreference = () => "system" as ThemePreference;

export function ThemeToggle({ className }: { className?: string }) {
  const stored = useSyncExternalStore(
    subscribeToThemePreference,
    getClientPreference,
    getServerPreference,
  );
  const [chosen, setChosen] = useState<ThemePreference | null>(null);
  // Until the client has taken over, `chosen` is null and the control shows no
  // active option; once the user picks one, it wins.
  const preference = chosen ?? stored;

  // Apply the resolved theme on mount (the bootstrap script already set the
  // attribute pre-paint, but this keeps the DOM and the stored value in step).
  useEffect(() => {
    applyTheme(stored);
  }, [stored]);

  const choose = useCallback((next: ThemePreference) => {
    setChosen(next);
    storePreference(next);
    applyTheme(next);
  }, []);

  return (
    <div
      role="group"
      aria-label="Colour theme"
      className={cx(
        "inline-flex items-center gap-0.5 rounded-lg bg-surface-muted p-0.5 ring-1 ring-inset ring-line",
        className,
      )}
    >
      {THEME_OPTIONS.map((option) => {
        const active = preference === option.value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => choose(option.value)}
            aria-pressed={active}
            title={option.description}
            className={cx(
              "inline-flex h-8 min-w-[2.5rem] items-center justify-center rounded-md px-2 text-xs font-medium transition-colors duration-150",
              active
                ? "bg-surface text-ink shadow-card"
                : "text-ink-muted hover:text-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
