"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { NotePlayer } from "@/components/notes/notePlayer";
import { useT } from "@/lib/i18n";
import { hitsAt, type Hit } from "./EqWordmark";
import { TUNES } from "./tunes";

/*
 * The footer's player bar. Resting, it shows the page as a song: the knob is how far down you are, and
 * dragging it moves the page. ▶ plays a tune (then the bar is that tune's), ⏭ the next one, ⏮ goes back
 * to the top.
 */

/** The page as a song is this long, in seconds. */
const PAGE_SECONDS = 225;

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const pageHeight = () => Math.max(0, document.documentElement.scrollHeight - window.innerHeight);

const smooth = () => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

const skip = "grid size-9 place-items-center rounded-full text-[#8e8e93] transition-colors hover:text-white";

export function FooterPlayer({ onSounding }: { /** Told how to ask what is playing now, for the equalizer. */ onSounding: (ask: () => Hit[]) => void }) {
  const t = useT("footer");
  const player = useRef<NotePlayer | null>(null);
  const tune = useRef(0);
  const [playing, setPlaying] = useState(false);
  /** Where the tune is, in ms. Above 0 the bar shows the tune, else the page. */
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(TUNES[0]!.endMs);
  const [page, setPage] = useState(1);

  useEffect(() => {
    const read = () => {
      const all = pageHeight();
      setPage(all ? Math.min(1, Math.max(0, window.scrollY / all)) : 1);
    };
    read();
    window.addEventListener("scroll", read, { passive: true });
    const size = new ResizeObserver(read);
    size.observe(document.body);
    return () => {
      window.removeEventListener("scroll", read);
      size.disconnect();
    };
  }, []);

  const stop = useCallback(() => {
    player.current?.stop();
    onSounding(() => []);
    setPlaying(false);
  }, [onSounding]);

  // A page that is left stays alive, hidden: its tune must not go on.
  useLayoutEffect(() => () => stop(), [stop]);

  const play = async (from: number) => {
    const p = (player.current ??= new NotePlayer());
    const { notes, endMs } = TUNES[tune.current]!;
    setLength(endMs);
    setAt(Math.max(1, from));
    setPlaying(true);
    onSounding(() => (p.playing ? hitsAt(notes, p.position()) : []));
    try {
      await p.play({
        notes: () => notes,
        fromMs: from,
        endMs,
        onEnd: () => {
          setPlaying(false);
          setAt(0);
        },
      });
    } catch {
      // No sound on this device: the button simply goes back.
      stop();
      setAt(0);
    }
  };

  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => {
      if (player.current?.playing) setAt(Math.max(1, player.current.position()));
    }, 100);
    return () => clearInterval(timer);
  }, [playing]);

  const toggle = () => {
    if (playing) {
      // Read before stopping: stop() keeps no position.
      const here = player.current?.position() ?? 0;
      stop();
      setAt(Math.max(1, here));
    } else void play(at >= length ? 0 : at);
  };

  const next = () => {
    tune.current = (tune.current + 1) % TUNES.length;
    void play(0);
  };

  const toTop = () => {
    stop();
    setAt(0);
    window.scrollTo({ top: 0, behavior: smooth() });
  };

  const inTune = at > 0;
  const value = inTune ? Math.min(1, at / length) : page;

  const seek = (share: number) => {
    if (!inTune) return window.scrollTo({ top: share * pageHeight() });
    const to = Math.max(1, share * length);
    if (playing) void play(to);
    else setAt(to);
  };

  return (
    <div className="flex items-center gap-3 text-xs text-[#8e8e93] tabular-nums sm:gap-4">
      <div className="flex items-center gap-0.5 sm:gap-1">
        <button type="button" className={skip} onClick={toTop} aria-label={t("top")} title={t("top")}>
          <SkipBack className="size-4 fill-current" aria-hidden />
        </button>
        <button
          type="button"
          onClick={toggle}
          aria-label={playing ? t("pause") : t("play")}
          title={playing ? t("pause") : t("play")}
          className="grid size-[38px] place-items-center rounded-full bg-[linear-gradient(105deg,#e0407e_0%,#ff4d5e_45%,#ee5a24_100%)] text-white shadow-[0_10px_24px_-8px_rgba(255,77,94,.8)] transition-transform hover:scale-105 active:scale-95"
        >
          {playing ? <Pause className="size-4 fill-current" aria-hidden /> : <Play className="ml-0.5 size-4 fill-current" aria-hidden />}
        </button>
        <button type="button" className={skip} onClick={next} aria-label={t("next")} title={t("next")}>
          <SkipForward className="size-4 fill-current" aria-hidden />
        </button>
      </div>
      <span aria-hidden>{clock(inTune ? at / 1000 : page * PAGE_SECONDS)}</span>
      <input
        type="range"
        min={0}
        max={1000}
        value={Math.round(value * 1000)}
        onChange={(e) => seek(Number(e.target.value) / 1000)}
        aria-label={inTune ? t("seekTune") : t("seekPage")}
        className="sf-range min-w-0 flex-1"
        style={{ "--p": `${(value * 100).toFixed(1)}%` } as CSSProperties}
      />
      <span aria-hidden>{clock(inTune ? length / 1000 : PAGE_SECONDS)}</span>
    </div>
  );
}
