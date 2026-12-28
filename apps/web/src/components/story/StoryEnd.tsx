"use client";

import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { Music, Square } from "lucide-react";
import { signInFirst } from "@/components/auth/signInStore";
import { NotePlayer } from "@/components/notes/notePlayer";
import { MusicLinkButton } from "@/components/MusicButton";
import { useT } from "@/lib/i18n";
import { storySerif, useStoryLang } from "./StoryLang";
import { useReducedMotion, useTick } from "./useTick";

/** The piano's white keys, C4 to E5, and the black keys by the white key they follow. */
const WHITES = [60, 62, 64, 65, 67, 69, 71, 72, 74, 76];
const BLACKS = [
  { midi: 61, after: 0 }, { midi: 63, after: 1 }, { midi: 66, after: 3 }, { midi: 68, after: 4 },
  { midi: 70, after: 5 }, { midi: 73, after: 7 }, { midi: 75, after: 8 },
];

/** A small climbing tune, "step by step": the note and how long it lasts, in ms. */
const TUNE: [number, number][] = [
  [60, 300], [64, 300], [67, 300], [64, 300], [62, 300], [65, 300], [69, 300], [65, 300],
  [64, 300], [67, 300], [71, 300], [67, 300], [69, 300], [72, 300], [74, 300], [76, 900],
];

/** The wave the notes travel along, and the staff's five lines follow. */
const WAVE = "M-40 92 C 140 20, 300 150, 480 86 S 800 20, 960 78 S 1150 110, 1240 50";

const NOTES = ["♪", "♫", "♩", "♬"];

/** A note that has just jumped off a key: where it starts (% across the keys) and how it drifts. */
type Flying = { id: number; x: number; note: string; color: string; size: number; dx: number; dy: number; turn: number; wait: number };

/** Where a key's middle sits, as a % of the keyboard's width. */
const keyX = (midi: number) => {
  const white = WHITES.indexOf(midi);
  if (white >= 0) return (white + 0.5) * 10;
  return ((BLACKS.find((k) => k.midi === midi)?.after ?? 0) + 1) * 10;
};

/**
 * The landing page's last section: a staff that flows like a wave with notes riding it, the founder's
 * closing words lighting up like a lyric, a small piano anyone can play (or let play its tune), and the
 * two ways in. Sound only comes after a tap.
 */
export function StoryEnd({ inApp }: { inApp?: boolean }) {
  const { t, shown } = useStoryLang();
  const tf = useT("front");
  // useId's colons do not survive inside url(#…), so keep only safe characters.
  const id = useId().replace(/[^\w-]/g, "");
  const grad = `sd-end-${id}`;
  const path = `sd-wave-${id}`;

  const words = t.endQuote.split(" ");
  const beat = useTick(350, shown);
  const lit = beat >= 10_000 ? words.length : beat % (words.length + 8);

  const moving = !useReducedMotion();

  const player = useRef<NotePlayer | null>(null);
  const timers = useRef<number[]>([]);
  const [down, setDown] = useState<number | null>(null);
  const [tune, setTune] = useState(false);
  const [flying, setFlying] = useState<Flying[]>([]);
  const made = useRef(0);

  /** Two or three notes rise from the pressed key; each leaves the page when its flight ends. */
  const burst = (midi: number) => {
    if (!moving) return;
    const pick = (min: number, max: number) => min + Math.random() * (max - min);
    const born = Array.from({ length: Math.random() < 0.5 ? 2 : 3 }, (_, i): Flying => {
      const n = made.current++;
      return {
        id: n,
        x: keyX(midi),
        note: NOTES[Math.floor(Math.random() * NOTES.length)],
        color: `var(--sm-accent${["", "2", "3"][n % 3]})`,
        size: pick(22, 40),
        dx: pick(-70, 70),
        dy: -pick(130, 260),
        turn: pick(-35, 35),
        wait: i * 0.12,
      };
    });
    setFlying((all) => [...all, ...born].slice(-40));
  };

  const stop = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setTune(false);
    setDown(null);
  };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const press = (midi: number) => {
    player.current ??= new NotePlayer();
    void player.current.hear(midi, 100).catch(() => {});
    setDown(midi);
    burst(midi);
    timers.current.push(window.setTimeout(() => setDown((d) => (d === midi ? null : d)), 260));
  };

  const playTune = () => {
    if (tune) return stop();
    stop();
    setTune(true);
    let when = 0;
    for (const [midi, ms] of TUNE) {
      timers.current.push(window.setTimeout(() => press(midi), when));
      when += ms;
    }
    timers.current.push(window.setTimeout(() => setTune(false), when));
  };

  return (
    <section aria-labelledby="end-title" className="overflow-hidden bg-fg/[0.03] pt-14 pb-24">
      {/* The viewBox holds the whole wave, and the height follows the width, so no line is cut off.
          Not a scroll anchor: the browser would follow a riding note and drift the page up and down. */}
      <svg viewBox="0 -4 1200 148" preserveAspectRatio="xMidYMid slice" className="block aspect-[1200/148] min-h-[150px] w-full [overflow-anchor:none]" aria-hidden>
        <defs>
          <linearGradient id={grad} x1="0" x2="1200" y1="0" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0" style={{ stopColor: "var(--sm-accent2)" }} />
            <stop offset="0.5" style={{ stopColor: "var(--sm-accent)" }} />
            <stop offset="1" style={{ stopColor: "var(--sm-accent3)" }} />
          </linearGradient>
          <path id={path} d={WAVE} />
        </defs>
        {[-24, -12, 0, 12, 24].map((y) => (
          <use key={y} href={`#${path}`} y={y} fill="none" stroke={`url(#${grad})`} strokeWidth="1.5" opacity={y ? 0.45 : 0.9} />
        ))}
        {["♪", "♫", "♩", "♬", "♪", "♫"].map((note, i) => (
          <text key={i} fontSize="34" textAnchor="middle" fill={`var(--sm-accent${["", "2", "3"][i % 3]})`} {...(moving ? {} : { x: 120 + i * 190, y: 80 })}>
            {note}
            {moving && (
              <animateMotion dur="12s" begin={`${-2 * i}s`} repeatCount="indefinite">
                <mpath href={`#${path}`} />
              </animateMotion>
            )}
          </text>
        ))}
      </svg>

      <div className="mx-auto max-w-6xl px-4 text-center sm:px-6">
        <h2
          id="end-title"
          className="mx-auto mt-8 max-w-[760px] text-[27px] leading-[1.5] font-semibold text-balance lg:text-[40px]"
          style={{ fontFamily: storySerif(shown) }}
        >
          {words.map((w, i) => (
            <span key={i}>
              <span
                className={`inline-block transition-all duration-300 ${i < lit ? "text-fg" : "text-fg/30"} ${i === lit - 1 && lit < words.length ? "-translate-y-1 !text-accent" : ""}`}
              >
                {w}
              </span>{" "}
            </span>
          ))}
        </h2>
        <p className="mt-3 text-[15px] text-muted">
          <span className="font-semibold text-fg">— {t.name}</span> · {t.role}
        </p>

        {/* The piano */}
        <div dir="ltr" className="mx-auto mt-10 max-w-[520px] rounded-[24px] border border-line bg-bg p-3 shadow-[0_24px_60px_-24px_rgba(255,77,94,0.45)]">
          <div className="mb-3 flex items-center gap-3">
            <button
              type="button"
              onClick={playTune}
              aria-label={tf(tune ? "pause" : "play", { title: t.songTitle })}
              className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-[linear-gradient(105deg,#e0407e_0%,#ff4d5e_45%,#ee5a24_100%)] text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {tune ? <Square className="size-3.5 fill-current" aria-hidden /> : <Music className="size-4" aria-hidden />}
            </button>
            <span aria-hidden className="sd-wv flex h-8 min-w-0 flex-1 items-center justify-between overflow-hidden">
              {Array.from({ length: 36 }, (_, i) => (
                <span
                  key={i}
                  className="transition-transform duration-150"
                  style={{ height: 32, transform: `scaleY(${down === null ? 0.12 : 0.2 + Math.abs(Math.sin(i * 0.9 + down)) * 0.8})` }}
                />
              ))}
            </span>
          </div>
          <div className="relative flex h-[118px] gap-[3px]">
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0">
              {flying.map((f) => (
                <span
                  key={f.id}
                  onAnimationEnd={() => setFlying((all) => all.filter((o) => o.id !== f.id))}
                  className="sd-fly absolute top-0 leading-none"
                  style={
                    {
                      left: `${f.x}%`,
                      color: f.color,
                      fontSize: f.size,
                      animationDelay: `${f.wait}s`,
                      "--dx": `${f.dx}px`,
                      "--dy": `${f.dy}px`,
                      "--turn": `${f.turn}deg`,
                    } as CSSProperties
                  }
                >
                  {f.note}
                </span>
              ))}
            </div>
            {WHITES.map((midi) => (
              <button
                key={midi}
                type="button"
                aria-label={`♪ ${midi - 59}`}
                onPointerDown={() => press(midi)}
                onClick={(e) => e.detail === 0 && press(midi)}
                className={`min-w-0 flex-1 cursor-pointer rounded-b-lg border border-[#d1d1d6] transition-colors focus-visible:outline-2 focus-visible:outline-accent ${down === midi ? "bg-accent" : "bg-white"}`}
              />
            ))}
            {BLACKS.map((k) => (
              <button
                key={k.midi}
                type="button"
                aria-label={`♪ ${k.midi - 59}`}
                onPointerDown={() => press(k.midi)}
                onClick={(e) => e.detail === 0 && press(k.midi)}
                className={`absolute top-0 h-[70px] w-[6%] -translate-x-1/2 cursor-pointer rounded-b-md focus-visible:outline-2 focus-visible:outline-accent ${down === k.midi ? "bg-accent" : "bg-[#1d1d1f]"}`}
                style={{ left: `${(k.after + 1) * 10}%` }}
              />
            ))}
          </div>
        </div>

        <p className="mt-12 text-[22px] font-bold text-balance">{t.whoFor}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <MusicLinkButton href="/app/create" onClick={(e) => signInFirst(e, "/app/create")} size="lg" className="!rounded-full">
            {t.create}
          </MusicLinkButton>
          {!inApp && <MusicLinkButton href="/app" onClick={(e) => signInFirst(e, "/app")} size="lg" variant="secondary" className="!rounded-full">
            {t.home}
          </MusicLinkButton>}
        </div>
      </div>
    </section>
  );
}
