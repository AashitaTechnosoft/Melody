"use client";

import Link from "next/link";
import type { Song } from "@songmate/shared";
import { cx } from "./ui";
import { partColor } from "@/lib/theme";
import { useT } from "@/lib/i18n";

/** The Melody brand red, the same diagonal gradient as the app icon (mobile launcher icons and favicon). */
const BRAND_TILE = "linear-gradient(135deg, #FF5A68, #D5283F)";

/**
 * The Melody mark: the app icon's red rounded tile with a white "A" whose crossbar is a sound wave.
 * Drawn on the icon's own 1024 grid so it lines up with apps/web/src/app/icon.svg and the mobile icons.
 * The wave drifts slowly sideways, always (the owner wants the mark moving, like the old equaliser bars):
 * a longer wave slides one period (132 units) inside a nested viewport whose edges sit under the legs,
 * so the still frame is the icon. SMIL keeps it free of ids and of the reduced-motion CSS rule.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span className={cx("inline-grid shrink-0 overflow-hidden rounded-[23%]", className)} style={{ background: BRAND_TILE }} aria-hidden>
      <svg viewBox="0 0 1024 1024" className="size-full" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round">
        <svg x="380" y="560" width="264" height="120" viewBox="380 560 264 120">
          <path d="M252 628 q33 -54 66 0 t66 0 t66 0 t66 0 t66 0 t66 0 t66 0 t66 0" strokeWidth="52">
            <animateTransform attributeName="transform" type="translate" from="0 0" to="-132 0" dur="2.6s" repeatCount="indefinite" />
          </path>
        </svg>
        <path d="M318 784 L512 258 L706 784" strokeWidth="104" />
      </svg>
    </span>
  );
}

/**
 * The mark and the name. `byline` adds "by Aashita" under the name: used on the public pages
 * (landing, sign-in); inside the app the name is just "Melody".
 */
export function Logo({ href = "/", compact, byline }: { href?: string; compact?: boolean; byline?: boolean }) {
  const t = useT("commonUi");
  return (
    <Link href={href} className="inline-flex items-center gap-2 text-fg" aria-label={byline ? t("logoHomeBy") : t("logoHome")}>
      <LogoMark className={byline && !compact ? "size-8" : "size-6"} />
      {!compact &&
        (byline ? (
          <span className="flex flex-col leading-none">
            <span className="font-display text-lg leading-tight font-bold tracking-tight">Melody</span>
            <span className="text-[11px] font-medium tracking-wide text-muted">by Aashita</span>
          </span>
        ) : (
          <span className="font-display text-lg font-bold tracking-tight">Melody</span>
        ))}
    </Link>
  );
}

/** Animated equaliser bars used as a decorative "music is playing" motif. */
export function EqBars({ count = 5, className, color }: { count?: number; className?: string; color?: string }) {
  return (
    <span className={cx("inline-flex h-4 items-end gap-[3px]", className)} aria-hidden>
      {Array.from({ length: count }, (_, i) => (
        <span
          key={i}
          className="animate-eq w-[3px] origin-bottom rounded-full"
          style={{ height: "100%", background: color ?? "currentColor", animationDelay: `${(i * 0.17) % 0.9}s` }}
        />
      ))}
    </span>
  );
}

/** Deterministic 0..1 values from a string (stable per song, no Math.random during render). */
function seeded(key: string, n: number): number[] {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return Array.from({ length: n }, () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967295;
  });
}

/**
 * Square artwork for a song: a flat tile in the song's mood colour (deepened so white type reads
 * in both themes), the title's initial, and a short waveform strip unique to the song.
 */
export function SongCover({ song, size = "md", className }: { song: Song; size?: "sm" | "md" | "lg" | "fill"; className?: string }) {
  const [a] = song.coverGradient;
  const dims = { sm: "size-12 rounded-md", md: "size-16 rounded-lg", lg: "size-40 rounded-xl sm:size-52", fill: "aspect-square w-full rounded-lg" }[size];
  const big = size === "lg" || size === "fill";
  const initial = (song.title.trim()[0] ?? "S").toUpperCase();
  const bars = seeded(song.id, big ? 28 : 12);
  return (
    <div
      className={cx("relative shrink-0 overflow-hidden text-white", dims, className)}
      style={{ background: `color-mix(in oklab, ${a} 72%, #1b1916)` }}
      aria-hidden
    >
      <span
        className={cx(
          "absolute font-display leading-none font-bold tracking-tight text-white/90",
          big ? "top-3 left-4 text-6xl sm:text-7xl" : size === "md" ? "top-1.5 left-2 text-2xl" : "top-1 left-1.5 text-lg",
        )}
      >
        {initial}
      </span>
      <div className={cx("absolute right-0 left-0 flex items-end", big ? "bottom-4 h-10 gap-[3px] px-4" : "bottom-1.5 h-3 gap-px px-1.5")}>
        {bars.map((v, i) => (
          <span key={i} className="flex-1 rounded-full bg-white/45" style={{ height: `${20 + v * 80}%` }} />
        ))}
      </div>
      {song.isDuet && (
        <div className={cx("absolute flex gap-1", big ? "top-4 right-4" : "top-1 right-1")}>
          <span className={cx("rounded-full ring-1 ring-white/70", big ? "size-2.5" : "size-1.5")} style={{ background: partColor.male }} />
          <span className={cx("rounded-full ring-1 ring-white/70", big ? "size-2.5" : "size-1.5")} style={{ background: partColor.female }} />
        </div>
      )}
    </div>
  );
}
