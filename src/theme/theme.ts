import { useSyncExternalStore } from "react";

/**
 * Appearance preference: "system" follows the operating system / browser
 * (prefers-color-scheme), "light" and "dark" are explicit choices.
 *
 * - An explicit choice sets <html data-theme="light|dark">, the override that
 *   src/styles/tokens.css already supports, and is saved in localStorage
 *   under THEME_STORAGE_KEY so it survives reloads. Only the word "light" or
 *   "dark" is ever stored; nothing else is written.
 * - "system" removes both the attribute and the stored value, so the CSS
 *   media query decides again and nothing is persisted.
 * - Stored values other than "light" / "dark" are ignored.
 *
 * index.html applies a saved choice before the app loads to avoid a flash of
 * the wrong theme; it must use the same key and values (checked by a test).
 */

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "voxcase-theme";
export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

export interface ThemeState {
  readonly preference: ThemePreference;
  /** Whether the operating system / browser currently prefers dark. */
  readonly systemPrefersDark: boolean;
  /** The theme actually shown. */
  readonly resolved: ResolvedTheme;
}

/** "light" or "dark", or null for anything else (missing, invalid, "system"). */
export function parseStoredTheme(value: unknown): "light" | "dark" | null {
  return value === "light" || value === "dark" ? value : null;
}

function readStoredPreference(): ThemePreference {
  try {
    return parseStoredTheme(window.localStorage.getItem(THEME_STORAGE_KEY)) ?? "system";
  } catch {
    return "system"; // storage unavailable (e.g. blocked): follow the system
  }
}

function darkQuery(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(DARK_SCHEME_QUERY) : null;
}

function makeState(preference: ThemePreference, systemPrefersDark: boolean): ThemeState {
  const resolved: ResolvedTheme = preference === "system" ? (systemPrefersDark ? "dark" : "light") : preference;
  return { preference, systemPrefersDark, resolved };
}

function applyToDocument(preference: ThemePreference): void {
  const root = document.documentElement;
  if (preference === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", preference);
}

let state: ThemeState = makeState("system", false);
const listeners = new Set<() => void>();
let query: MediaQueryList | null = null;

function setState(next: ThemeState): void {
  if (
    next.preference === state.preference &&
    next.systemPrefersDark === state.systemPrefersDark &&
    next.resolved === state.resolved
  ) {
    return;
  }
  state = next;
  for (const listener of listeners) listener();
}

/** Re-read the saved preference and the system setting (startup or reload). */
function syncFromEnvironment(): void {
  setState(makeState(readStoredPreference(), darkQuery()?.matches ?? false));
}

function onSystemChange(event: MediaQueryListEvent): void {
  setState(makeState(state.preference, event.matches));
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    syncFromEnvironment();
    applyToDocument(state.preference);
    query = darkQuery();
    query?.addEventListener("change", onSystemChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      query?.removeEventListener("change", onSystemChange);
      query = null;
    }
  };
}

function getSnapshot(): ThemeState {
  // Before anything subscribes (first render), reflect the environment.
  if (listeners.size === 0) syncFromEnvironment();
  return state;
}

/** Choose an appearance. "system" clears the saved choice. */
export function setThemePreference(preference: ThemePreference): void {
  try {
    if (preference === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage unavailable: the choice still applies for this page.
  }
  applyToDocument(preference);
  setState(makeState(preference, darkQuery()?.matches ?? state.systemPrefersDark));
}

export function useTheme(): ThemeState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export const THEME_LABELS: Record<ThemePreference, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};
