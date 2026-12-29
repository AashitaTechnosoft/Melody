/**
 * Theme-aware colour references for inline styles and SVG.
 *
 * Every value is a CSS variable defined in globals.css for both the light (default) and the
 * dark theme, so components never hard-code a palette. Use `tint()` instead of appending a hex
 * alpha suffix (`${color}22`), which doesn't work on `var(...)` values.
 *
 * <canvas> can't resolve CSS variables: canvas code keeps the hex values from @songmate/shared
 * and is only drawn on surfaces pinned to the dark theme (data-theme="dark").
 */
export const c = {
  bg: "var(--sm-bg)",
  elevated: "var(--sm-bgElevated)",
  card: "var(--sm-card)",
  border: "var(--sm-border)",
  text: "var(--sm-text)",
  muted: "var(--sm-textMuted)",
  faint: "var(--sm-textFaint)",
  accent: "var(--sm-accent)",
  accent2: "var(--sm-accent2)",
  accent3: "var(--sm-accent3)",
  info: "var(--sm-info)",
  success: "var(--sm-success)",
  warning: "var(--sm-warning)",
  danger: "var(--sm-danger)",
} as const;

export const partColor = {
  male: "var(--sm-male)",
  female: "var(--sm-female)",
  both: "var(--sm-both)",
} as const;

export const verdictColor = {
  great: c.success,
  good: c.info,
  sharp: c.warning,
  flat: c.warning,
  late: c.accent3,
  missed: c.danger,
} as const;

/** `color` at `pct`% opacity. Works with hex, rgb() and var() values. */
export function tint(color: string, pct: number) {
  return `color-mix(in oklab, ${color} ${pct}%, transparent)`;
}

export type Theme = "light" | "dark";
/** A new name since light became the default, so a choice saved while the site opened dark is not carried over. */
export const THEME_KEY = "melody.theme";

/** Runs in <head> before first paint: applies a saved theme. Light is the default. */
export const themeScript = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t==="dark"||t==="light")document.documentElement.setAttribute("data-theme",t)}catch(e){}})()`;
