"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bot } from "lucide-react";
import { isUserLine, wordTimings, type SingChoice, type Song } from "@songmate/shared";
import { groupSections, isCatalog, SECTION_LABEL } from "@/lib/songs";
import { c, partColor, tint } from "@/lib/theme";
import { useLocalPrefs } from "@/lib/store";
import { isTimed } from "@/components/sing/key";
import type { Clock } from "@/components/sing/clock";
import { TypedLine } from "@/components/sing/TypedLine";
import { cx } from "@/components/ui";
import { useT } from "@/lib/i18n";

/** A line stays lit this long after its end. */
const LINGER_MS = 300;
/** A line lights up this long before its start (the position is read a few times a second). */
const LEAD_MS = 120;
/** The page doesn't follow the song this soon after the user scrolled it. */
const SCROLLED_MS = 4000;

/** Lyric time of the player a few times a second (null until it has been started), and exactly at any moment. */
function usePosition(audio: HTMLAudioElement | null, song: Song): { pos: number | null; clock: Clock } {
  const { lyricsOffsetBySong, headphonesDelayMs } = useLocalPrefs();
  // The same lyrics offset (set in the studio) and headphones delay as when singing.
  const sync = useRef({ offset: 0, delay: 0 });
  useEffect(() => {
    sync.current = { offset: lyricsOffsetBySong[song.id] ?? 0, delay: headphonesDelayMs };
  }, [lyricsOffsetBySong, headphonesDelayMs, song.id]);
  // The offset is in song time; the delay is real time, so it counts for more song when the player is faster.
  const clock = useCallback<Clock>(() => (audio ? audio.currentTime * 1000 - sync.current.offset - sync.current.delay * audio.playbackRate : 0), [audio]);
  const [pos, setPos] = useState<number | null>(null);
  useEffect(() => {
    if (!audio) return;
    let raf = 0;
    let last = 0;
    const read = () => setPos(clock());
    const tick = (now: number) => {
      if (now - last > 80) {
        last = now;
        read();
      }
      raf = requestAnimationFrame(tick);
    };
    const play = () => {
      cancelAnimationFrame(raf);
      last = 0;
      raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      read();
    };
    const end = () => {
      cancelAnimationFrame(raf);
      setPos(null);
    };
    audio.addEventListener("play", play);
    audio.addEventListener("pause", stop);
    audio.addEventListener("seeked", read);
    audio.addEventListener("ended", end);
    if (!audio.paused) play();
    return () => {
      cancelAnimationFrame(raf);
      audio.removeEventListener("play", play);
      audio.removeEventListener("pause", stop);
      audio.removeEventListener("seeked", read);
      audio.removeEventListener("ended", end);
    };
  }, [audio, clock]);
  return { pos, clock };
}

/** The lyrics of a song. While `audio` plays, the line being sung fills word by word in time with it. `onPhoto`: they sit on a photo, without cards. */
export function SongLyrics({ song, choice, audio, onPhoto = false }: { song: Song; choice: SingChoice; audio: HTMLAudioElement | null; onPhoto?: boolean }) {
  const t = useT("songParts");
  const tc = useT("commonUi");
  const { pos, clock } = usePosition(audio, song);
  const words = useMemo(() => song.lines.map((l) => (isTimed(l) ? wordTimings(l) : [])), [song.lines]);
  const box = useRef<HTMLDivElement>(null);
  const scrolledAt = useRef(0);
  const catalog = isCatalog(song);

  let active = -1;
  if (pos !== null)
    song.lines.forEach((l, i) => {
      // A little early, so the first word's fill is already there when it is sung.
      if (isTimed(l) && pos >= l.startMs - LEAD_MS && pos < l.endMs + LINGER_MS) active = i;
    });

  useEffect(() => {
    const note = () => {
      scrolledAt.current = Date.now();
    };
    window.addEventListener("wheel", note, { passive: true });
    window.addEventListener("touchmove", note, { passive: true });
    return () => {
      window.removeEventListener("wheel", note);
      window.removeEventListener("touchmove", note);
    };
  }, []);

  // Keep the line being sung in view, unless the user is looking somewhere else.
  useEffect(() => {
    if (active < 0 || !audio || audio.paused || Date.now() - scrolledAt.current < SCROLLED_MS) return;
    const el = box.current?.querySelector(`[data-line="${active}"]`);
    const r = el?.getBoundingClientRect();
    if (el && r && (r.top < 80 || r.bottom > window.innerHeight - 120)) el.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [active, audio]);

  return (
    <div ref={box} className="space-y-4">
      {groupSections(song.lines).map((g) => (
        <section key={g.items[0].line.id} className={cx("rounded-[24px] px-4 py-5 sm:px-6", onPhoto ? "py-3" : "bg-card")}>
          <h3 className="mb-3 text-sm font-semibold text-accent">{SECTION_LABEL[g.section]}</h3>
          <ul>
            {g.items.map(({ line, index }, i) => {
              // The found song's version is chosen on its own page, so nothing is dimmed here.
              const mine = catalog || isUserLine(line.part, choice);
              const now = index === active && pos !== null && words[index].length > 0;
              const sung = !now && pos !== null && isTimed(line) && pos >= line.endMs;
              const color = song.isDuet ? partColor[line.part] : c.accent;
              const newSinger = song.isDuet && line.part !== g.items[i - 1]?.line.part;
              return (
                <li
                  key={line.id}
                  data-line={index}
                  aria-current={now || undefined}
                  data-sung={sung || undefined}
                  className={cx("rounded-r-xl py-1.5 pr-5 transition-colors duration-300 sm:pr-10", song.isDuet ? "border-l-4 pl-4" : "-mx-3 rounded-l-xl pl-3", newSinger && i > 0 && "mt-4")}
                  style={{ ...(song.isDuet && { borderColor: color }), ...(now && { background: tint(color, 14) }) }}
                >
                  {newSinger && (
                    <span className="mb-0.5 flex items-center gap-1.5 text-[13px] font-semibold" style={{ color }}>
                      {tc(line.part === "male" ? "partMale" : line.part === "female" ? "partFemale" : "partBoth")}
                      {!mine && <Bot className="size-4" aria-label={t("partnerSings")} />}
                    </span>
                  )}
                  {/* Sung lines turn grey, the line to sing now grows (by scale, so it never wraps differently), the rest wait. */}
                  <span
                    className={cx(
                      "block min-w-0 origin-left text-xl leading-[1.6] break-words transition-[color,scale] duration-300 sm:text-[1.375rem]",
                      (mine || now) && "font-semibold",
                      now && "scale-[1.07]",
                      sung ? "text-faint" : !mine && !now && "text-fg/75",
                    )}
                  >
                    {now ? <TypedLine words={words[index]} clock={clock} color={color} /> : line.text}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
