import Link from "next/link";
import { ChevronDown, Mic } from "lucide-react";
import { cx, LinkButton } from "@/components/ui";

/*
 * Three sine waves (one wavelength = 240px) slide left through a pulsing mic while notes rise off it.
 * Each wave is one SVG path, three times wider than any screen needs, that slides by exactly one
 * wavelength per loop, so it never shows a seam. Colours are theme variables: it works in light and dark.
 */
const WAVE_W = 2880;
const wave = (amp: number) => {
  let d = `M0 120 Q60 ${120 - amp} 120 120`;
  for (let x = 240; x <= WAVE_W; x += 120) d += ` T${x} 120`;
  return d;
};

const WAVES = [
  { amp: 90, color: "var(--sm-accent)", width: 3, opacity: 1, secs: 4, offset: 0 },
  { amp: 50, color: "var(--sm-accent2)", width: 2, opacity: 0.7, secs: 6.5, offset: -60 },
  { amp: 120, color: "var(--sm-accent3)", width: 1.5, opacity: 0.45, secs: 9, offset: -150 },
];

const NOTES = [
  { dx: -180, size: 26, color: "var(--sm-accent)", delay: 0 },
  { dx: 140, size: 22, color: "var(--sm-accent2)", delay: -0.9 },
  { dx: -60, size: 30, color: "var(--sm-accent3)", delay: -1.8 },
  { dx: 220, size: 24, color: "var(--sm-accent)", delay: -2.7 },
  { dx: -240, size: 20, color: "var(--sm-accent2)", delay: -3.6 },
  { dx: 70, size: 28, color: "var(--sm-accent)", delay: -4.5 },
  { dx: -120, size: 22, color: "var(--sm-accent3)", delay: -5.3 },
];

/** An eighth note, filled with currentColor. */
export function NoteGlyph({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <ellipse cx="8" cy="18" rx="5" ry="3.6" transform="rotate(-20 8 18)" fill="currentColor" />
      <path d="M12.6 17V3.5c2.4 1 5.4 2.6 5.4 6.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** The mic with rings spreading out of it; links into the app. `small` is the closing section's copy. */
export function PulsingMic({ href, small, label }: { href: string; small?: boolean; label: string }) {
  const box = small ? "size-16 -left-8 -top-8" : "size-24 -left-12 -top-12";
  return (
    <div className="absolute top-1/2 left-1/2 size-0">
      {[0, -1, -2].map((d) => (
        <span
          key={d}
          className={cx("absolute rounded-full border-2 border-accent [animation:ring-out_3s_ease-out_infinite]", box)}
          style={{ animationDelay: `${d}s` }}
          aria-hidden
        />
      ))}
      {!small &&
        NOTES.map((n, i) => (
          <span
            key={i}
            className="absolute -top-10 -left-3 opacity-0 [animation:note-rise_6s_ease-out_infinite]"
            style={{ color: n.color, animationDelay: `${n.delay}s`, ["--dx" as string]: `${n.dx}px` }}
            aria-hidden
          >
            <NoteGlyph size={n.size} />
          </span>
        ))}
      <Link
        href={href}
        aria-label={label}
        className={cx(
          "absolute grid place-items-center rounded-full bg-accent text-accent-ink shadow-[0_8px_30px_color-mix(in_oklab,var(--sm-accent)_35%,transparent)] transition-transform hover:scale-105 active:scale-95",
          box,
        )}
      >
        <Mic className={small ? "size-7" : "size-9"} strokeWidth={2} aria-hidden />
      </Link>
    </div>
  );
}

/**
 * Fills the first screen below the 4rem header (see SiteHeader), so the band after it starts exactly
 * at the fold and never shows half-cut. The wave shrinks on short screens so the buttons stay in view.
 */
export function SoundWaveHero({ href, label, createHref }: { href: string; label: string; createHref: string }) {
  return (
    <section
      className="relative flex min-h-[calc(100svh-4rem)] flex-col items-center justify-center pb-20"
      aria-labelledby="hero-title"
    >
      <div className="motion-always relative h-[clamp(200px,40svh,380px)] w-full overflow-hidden">
        <div className="absolute inset-x-0 top-1/2 h-60 -translate-y-1/2" aria-hidden>
          {WAVES.map((w) => (
            <div
              key={w.secs}
              className="absolute top-0 [animation:wave-slide_linear_infinite]"
              style={{ left: w.offset, width: WAVE_W, animationDuration: `${w.secs}s` }}
            >
              <svg width={WAVE_W} height="240" viewBox={`0 0 ${WAVE_W} 240`}>
                <path d={wave(w.amp)} fill="none" stroke={w.color} strokeOpacity={w.opacity} strokeWidth={w.width} strokeLinecap="round" />
              </svg>
            </div>
          ))}
        </div>
        <PulsingMic href={href} label={label} />
      </div>
      <h1 id="hero-title" className="px-4 text-center text-[2.5rem] leading-none font-bold tracking-[-0.04em] sm:text-6xl">
        Tap and sing.
      </h1>
      <p className="mt-4 max-w-md px-6 text-center text-balance text-muted sm:text-lg">
        Sing any song while a line follows your voice, or turn one thought into a song of your own.
      </p>
      <div className="mt-7 flex flex-wrap justify-center gap-3 px-4">
        <LinkButton href={href} size="lg" className="!rounded-full">
          {label}
        </LinkButton>
        <LinkButton href={createHref} size="lg" variant="secondary" className="!rounded-full">
          Create a song
        </LinkButton>
      </div>
      <a
        href="#features"
        aria-label="See what Melody does"
        className="absolute bottom-4 left-1/2 grid size-11 -translate-x-1/2 place-items-center rounded-full text-muted transition-colors hover:text-fg"
      >
        <ChevronDown className="size-6" aria-hidden />
      </a>
    </section>
  );
}
