import { useEffect, useSyncExternalStore } from "react";
import { type Theme, useApp } from "./store";

const media = window.matchMedia("(prefers-color-scheme: dark)");

function subscribe(onChange: () => void) {
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

export function resolveTheme(theme: Theme, systemDark: boolean): "dark" | "light" {
  return theme === "system" ? (systemDark ? "dark" : "light") : theme;
}

/** Resolved theme, kept in sync with the `<html class="dark">` switch Tailwind reads. */
export function useResolvedTheme(): "dark" | "light" {
  const theme = useApp((s) => s.theme);
  const systemDark = useSyncExternalStore(subscribe, () => media.matches);
  const resolved = resolveTheme(theme, systemDark);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", resolved === "dark");
    document.documentElement.style.colorScheme = resolved;
  }, [resolved]);
  return resolved;
}
