import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/** Kept in sync with the inline script in index.html, which applies the
 * saved theme before React loads so the page never flashes white. */
export const THEME_STORAGE_KEY = "ainabi_theme";

const THEME_COLORS: Record<Theme, string> = { light: "#155DFC", dark: "#0b0f19" };

const listeners = new Set<() => void>();

function readSaved(): Theme | null {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
}

function systemTheme(): Theme {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function getTheme(): Theme {
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  return readSaved() ?? systemTheme();
}

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
  listeners.forEach((l) => l());
}

export function setTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* private mode — the choice just won't survive a reload */
  }
  apply(theme);
}

// No explicit choice yet: follow the phone/OS when it switches day/night.
window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
  if (!readSaved()) apply(systemTheme());
});

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme);
  return {
    theme,
    setTheme,
    toggleTheme: () => setTheme(theme === "dark" ? "light" : "dark"),
  };
}
