"use client";

import { useCallback, useLayoutEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { THEME_KEY, type Theme } from "@/lib/theme";
import { cx } from "./ui";
import { useT } from "@/lib/i18n";

/** Fired on window whenever the theme changes, so every toggle on the page stays in sync. */
const THEME_EVENT = "songmate:theme";

export function readTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

/** Applies `theme` to <html> and the browser chrome colour (keep in sync with --sm-bg in globals.css). */
export function applyTheme(theme: Theme) {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#000000" : "#FFFFFF");
}

/** Applies, saves and broadcasts a theme choice. */
export function saveTheme(theme: Theme) {
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* private mode: the choice lasts for this page only */
  }
  window.dispatchEvent(new CustomEvent<Theme>(THEME_EVENT, { detail: theme }));
}

/**
 * Current theme plus a setter that applies and saves it. The inline script in the root layout
 * applies the saved theme before paint; this re-applies it after React's dev-mode remount resets
 * <html> attributes. Server render always assumes light, the default.
 */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setThemeState] = useState<Theme>("light");

  useLayoutEffect(() => {
    const t = readTheme();
    applyTheme(t);
    // Sync with the stored theme once mounted.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setThemeState(t);
    const onChange = (e: Event) => setThemeState((e as CustomEvent<Theme>).detail);
    window.addEventListener(THEME_EVENT, onChange);
    return () => window.removeEventListener(THEME_EVENT, onChange);
  }, []);

  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    saveTheme(t);
  }, []);

  return [theme, setTheme];
}

/** Light/dark switch: an icon button, or icon plus label with `withLabel`. */
export function ThemeToggle({ className, withLabel }: { className?: string; withLabel?: boolean }) {
  const t = useT("commonUi");
  const [theme, setTheme] = useTheme();
  const Icon = theme === "dark" ? Sun : Moon;
  const label = theme === "dark" ? t("toLight") : t("toDark");
  return (
    <button
      type="button"
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      aria-label={label}
      title={label}
      className={cx(
        // 44px to tap. The icon-only button keeps the 36px footprint it always had in its row.
        "inline-flex h-11 items-center gap-2 rounded-md text-sm text-muted transition-colors duration-150 hover:bg-fg/[0.05] hover:text-fg",
        withLabel ? "px-2.5" : "-m-1 w-11 justify-center",
        className,
      )}
    >
      <Icon className="size-[18px]" strokeWidth={1.75} />
      {withLabel && <span>{theme === "dark" ? t("lightMode") : t("darkMode")}</span>}
    </button>
  );
}
