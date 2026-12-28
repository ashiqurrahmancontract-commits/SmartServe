"use client";

/**
 * Colour-theme preference.
 *
 * Three states are supported: "light", "dark", and "system". The choice is
 * persisted in localStorage and applied as `data-theme` on `<html>`, which
 * is what `globals.css` keys its dark token overrides off.
 *
 * Two rules keep this free of hydration problems:
 *
 *  1. The server never knows the preference, so the server-rendered markup
 *     never depends on it. `ThemeScript` (inlined in the document head)
 *     applies the stored preference BEFORE first paint, so there is no flash
 *     of the wrong theme — the HTML itself is theme-independent.
 *  2. The React-side hook starts in the "idle" state and only reports the
 *     resolved theme once mounted, so the first client render matches the
 *     server render exactly.
 */

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "smartserve.theme";

export const THEME_OPTIONS: Array<{
  value: ThemePreference;
  label: string;
  description: string;
}> = [
  {
    value: "light",
    label: "Light",
    description: "Always use the light palette",
  },
  {
    value: "dark",
    label: "Dark",
    description: "Always use the dark palette",
  },
  {
    value: "system",
    label: "System",
    description: "Follow the device setting",
  },
];

function isThemePreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export function readStoredPreference(): ThemePreference {
  if (typeof window === "undefined") return "system";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemePreference(raw) ? raw : "system";
  } catch {
    // Private-mode Safari and locked-down browsers can throw on access.
    return "system";
  }
}

export function systemPrefersDark(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "system") {
    return systemPrefersDark() ? "dark" : "light";
  }
  return preference;
}

export function applyTheme(preference: ThemePreference): ResolvedTheme {
  const resolved = resolveTheme(preference);
  if (typeof document !== "undefined") {
    document.documentElement.dataset.theme = resolved;
  }
  return resolved;
}

export function storePreference(preference: ThemePreference): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Preference simply does not persist; the session still works.
  }
}

/**
 * Inline script that runs before first paint.
 *
 * Kept as a string rather than a React component so it can be injected into
 * `<head>` with `dangerouslySetInnerHTML`. It contains no user data and no
 * secrets — it only reads a theme key and sets one attribute.
 */
export const THEME_BOOTSTRAP_SCRIPT = `(function(){try{var k=${JSON.stringify(
  THEME_STORAGE_KEY,
)};var p=localStorage.getItem(k);if(p!=="light"&&p!=="dark"&&p!=="system"){p="system";}var d=p==="dark"||(p==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var e=document.documentElement;e.dataset.theme=d?"dark":"light";e.dataset.themePreference=p;}catch(e){}})();`;
